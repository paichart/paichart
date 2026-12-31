'use client';

import React from 'react';
import { Card } from '@/components/ui/Card';
import { HelpCircle, Lightbulb } from 'lucide-react';
import { DOC_GROUPS, DOCS_BASE } from '@/lib/support/docs';
import Link from 'next/link';

export default function SupportPage() {
  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h1 className="text-3xl font-bold mb-6">Support</h1>

      <Card className="p-6 mb-6">
        <h2 className="text-xl font-semibold mb-1">New here?</h2>
        <p className="text-muted-foreground"><Link href="/get-started" className="text-primary underline">Get started</Link>: connect your assistant, see a finished run, and what to ask first.</p>
      </Card>

      {/* The public documents */}
      <Card className="p-6 mb-6">
        <h2 className="text-xl font-semibold mb-1">Guides</h2>
        <p className="text-muted-foreground mb-5">
          They open on GitHub. <a className="text-primary underline" href={`${DOCS_BASE}README.md`} target="_blank" rel="noopener noreferrer">All documents</a>
        </p>
        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
          {DOC_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="font-semibold mb-2">{group.title}</h3>
              <ul className="space-y-2">
                {group.docs.map((d) => (
                  <li key={d.href} className="text-sm">
                    <a className="text-primary underline" href={d.href} target="_blank" rel="noopener noreferrer">{d.title}</a>
                    <span className="block text-muted-foreground">{d.about}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Card>

      {/* Quick Links */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link href="/support/request">
          <Card className="p-6 hover:bg-muted/50 transition-colors cursor-pointer">
            <div className="flex items-center gap-3 mb-2">
              <HelpCircle className="h-5 w-5 text-blue-500" />
              <h3 className="text-lg font-semibold">Support Request</h3>
            </div>
            <p className="text-sm text-muted-foreground">
              Report technical issues, access problems, or data issues.
            </p>
          </Card>
        </Link>

        <Link href="/support/feature">
          <Card className="p-6 hover:bg-muted/50 transition-colors cursor-pointer">
            <div className="flex items-center gap-3 mb-2">
              <Lightbulb className="h-5 w-5 text-yellow-500" />
              <h3 className="text-lg font-semibold">Feature Request</h3>
            </div>
            <p className="text-sm text-muted-foreground">
              Suggest new features, improvements, or integrations.
            </p>
          </Card>
        </Link>
      </div>
    </div>
  );
}
