import { NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import { config } from '../../../../lib/config';
import { isValidEmail } from '../../../../lib/utils';
import { generateVerificationEmail, sendEmail } from '../../../../lib/email';
import { UserRole } from '@prisma/client';
import { TrialConfiguration, MCPToolConfiguration, MCPToolPermissions } from '../../../../lib/types/oauth';
import * as crypto from 'crypto';
import { z } from 'zod';
import { registrationLimiter } from '@/lib/middleware/rate-limit';
import { defaultUserRole, registrationAllowed, mailProviderConfigured } from '@/lib/auth/registration-policy';
import { authLogger } from '@/lib/logger';
import { readJsonBody, payloadTooLargeResponse } from '@/lib/utils/read-json-body';

// Comprehensive User Registration validation schema
const RegisterUserSchema = z.object({
  email: z.string()
    .email('Invalid email format')
    .max(255, 'Email too long')
    .toLowerCase()
    .refine((email) => {
      // Block disposable email domains (common spam sources)
      const disposableDomains = [
        'tempmail.com', 'throwaway.email', '10minutemail.com',
        'guerrillamail.com', 'mailinator.com'
      ];
      const domain = email.split('@')[1];
      return !disposableDomains.includes(domain);
    }, {
      message: 'Disposable email addresses are not allowed'
    }),
  name: z.string()
    .min(1, 'Name is required')
    .max(255, 'Name too long')
    .regex(/^[a-zA-Z\s'-]+$/, 'Name contains invalid characters'),

  // Trial registration (optional)
  trial: z.string()
    .uuid('Invalid trial code format')
    .optional()

  // No provider details here (2026-12-28): this route is anonymous, so it cannot know they are true. An account from GitHub, Google or
  // Microsoft is created only by the OAuth callback. An `oauthData` key in the body is ignored; the ordinary email check applies.
});

export async function POST(request: Request) {
  try {
    // ✅ PHASE 2: Rate limiting check (5 attempts per hour)
    const rateLimitResponse = registrationLimiter(request as any);
    if (rateLimitResponse) {
      return rateLimitResponse; // Rate limit exceeded
    }

    // ✅ Enhanced validation with Zod
    const data = await readJsonBody(request);

    // ✅ P1 FIX: Use safeParse instead of try/catch with .parse()
    const result = RegisterUserSchema.safeParse(data);

    if (!result.success) {
      return NextResponse.json({
        validationErrors: result.error.errors.reduce((acc, err) => {
          const field = err.path[0] as string;
          if (!acc[field]) acc[field] = [];
          acc[field].push(err.message);
          return acc;
        }, {} as Record<string, string[]>)
      }, { status: 400 });
    }

    const validated = result.data;

    const { email, name, trial } = validated;

    // Self-host policy (D7-B). Both checks sit BEFORE the existing-user lookup so a disabled or
    // mail-less install never deletes a pending row or inserts one it cannot verify.
    if (!registrationAllowed()) {
      return NextResponse.json({ error: 'Registration is disabled on this server. Ask an administrator to create your account.' }, { status: 403 });
    }
    if (!mailProviderConfigured()) {
      return NextResponse.json(
        { error: 'Email registration is unavailable: this server has no mail provider configured, so the verification email that lets you set a password cannot be sent. Ask an administrator to create your account.' },
        { status: 503 }
      );
    }

    // Check if user already exists (generic error to prevent account enumeration)
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        isVerified: true,
        oauthProvider: true,
        lastLoginAt: true,
        role: true,
        verificationToken: true,
      },
    });

    if (existingUser) {
      // Only an abandoned registration is replaced. An account somebody uses, or an administrator, is never deleted by an anonymous
      // request, verified or not: its projects would go with it (2026-12-28).
      // Only a registration carries a verification token; an account made by an administrator does not.
      const inUse = !existingUser.verificationToken || !!existingUser.oauthProvider || !!existingUser.lastLoginAt || existingUser.role === 'ADMIN' || existingUser.role === 'SUPER_ADMIN';
      if (existingUser.isVerified || inUse) {
        // ✅ SECURITY: Use generic message to prevent account enumeration
        return NextResponse.json(
          { error: 'Registration failed. Please contact support if you need assistance.' },
          { status: 400 }
        );
      } else {
        // If user exists but not verified, delete the old record
        const removed = await prisma.user.deleteMany({
          where: { id: existingUser.id, isVerified: false, oauthProvider: null, lastLoginAt: null, verificationToken: { not: null } },
        });
        if (removed.count === 0) { // it changed since the read above
          return NextResponse.json({ error: 'Registration failed. Please contact support if you need assistance.' }, { status: 400 });
        }
      }
    }

    // Handle trial registration (users coming from trial request)
    let trialRequest = null;
    if (trial) {
      // Find trial request by trial code
      trialRequest = await prisma.mCPTool.findFirst({
        where: {
          AND: [
            {
              configuration: {
                path: ['trialId'],
                equals: trial
              }
            },
            {
              configuration: {
                path: ['type'],
                equals: 'company_trial'
              }
            }
          ]
        }
      });
      
      if (trialRequest) {
        const config = trialRequest.configuration as unknown as unknown as TrialConfiguration;
        if (config?.contactEmail?.toLowerCase() !== email) { // BC49 FIX: case-insensitive email comparison
          return NextResponse.json(
            { error: 'Trial code email mismatch' },
            { status: 400 }
          );
        }
      }
    }

    const verificationToken: string = crypto.randomBytes(32).toString('hex');
    const verificationTokenExpiry: Date = new Date(Date.now() + config.auth.verificationTokenExpiry * 60 * 1000);

    // BC50 FIX: Wrap user creation + trial linkage in transaction to prevent orphan records
    const user = await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email,
          name,
          verificationToken,
          isVerified: false, // set only by the link in the verification email
          verifiedAt: null,
          password: crypto.randomBytes(32).toString('hex'),
          role: defaultUserRole() as UserRole, // DEFAULT_USER_ROLE (unset → DEMO_USER, the SaaS default)
          lastLoginAt: null
        },
        select: {
          id: true,
          email: true,
          name: true,
          isVerified: true
        },
      });

      // Link trial request to user if applicable
      if (trialRequest) {
        await tx.mCPTool.update({
          where: { id: trialRequest.id },
          data: {
            configuration: {
              ...(trialRequest.configuration as unknown as TrialConfiguration || {}),
              userId: newUser.id,
              status: 'ACTIVE_TRIAL',
              activatedAt: new Date().toISOString()
            },
            permissions: {
              ...(trialRequest.permissions as MCPToolPermissions || {}),
              owner: newUser.id
            }
          }
        });

        authLogger.info({ userId: newUser.id, trialId: trial }, 'trial linked to user');
      }

      return newUser;
    });

    const { html, text } = generateVerificationEmail(verificationToken, user.name);
    await sendEmail({
      to: user.email,
      subject: 'Verify your email address',
      html,
      text,
    });

    return NextResponse.json({
      message: 'Verification email sent',
      email: user.email,
      requiresVerification: true
    }, { status: 201 });
  } catch (error) {
    const tooLarge = payloadTooLargeResponse(error); if (tooLarge) return tooLarge;
    authLogger.error({ err: error }, 'registration error');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
