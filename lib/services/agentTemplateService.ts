import logger from '@/lib/logger';
import { prisma } from '../prisma';
import { AgentCategory, AgentPriority, AgentTemplateStatus, AgentComplexity, Prisma, TemplateType } from '@prisma/client';
import {
  applyTemplateSafe,
  detectPromptInjection,
  validateTemplateVariables,
  InjectionDetectionResult
} from '@/lib/security/prompt-injection-prevention';

/**
 * Agent Template Configuration Interface
 */
export interface AgentTemplateConfig {
  name: string;
  description?: string;
  category: AgentCategory;
  templateType?: TemplateType;
  defaultRole: string;
  promptTemplate: string;
  capabilities: Record<string, any>;
  constraints: Record<string, any>;
  maxRetries?: number;
  timeout?: number;
  priority?: AgentPriority;
  inputSchema?: Record<string, any>;
  outputSchema?: Record<string, any>;
  contextTemplate?: Record<string, any>;
  metadata?: Record<string, any>;
  version?: string;
  status?: AgentTemplateStatus;
  isDefault?: boolean;
  tags?: string[];
}

/**
 * Prompt Generation Context
 */
export interface PromptGenerationContext {
  taskId?: string;
  povId?: string;
  phaseId?: string;
  variables: Record<string, any>;
  userContext?: Record<string, any>;
  systemContext?: Record<string, any>;
}

/**
 * Agent Template Validation Result
 */
export interface AgentTemplateValidation {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  suggestions: string[];
  compatibilityScore: number;
  performanceScore: number;
}

/**
 * Agent Template Service
 * Handles all agent template operations including creation, validation, application, and optimization
 */
export class AgentTemplateService {

  /**
   * Create a new agent template
   */
  static async createTemplate(config: AgentTemplateConfig, createdBy?: string): Promise<string> {
    logger.info({ templateName: config.name, category: config.category }, 'Creating agent template');

    // REFACTOR TRACKING: Log if metadata contains agentConfig
    if (config.metadata?.agentConfig) {
      logger.warn({ templateName: config.name, agentConfigKeys: Object.keys(config.metadata.agentConfig) }, 'Template uses legacy metadata.agentConfig structure');
    }

    try {
      // Validate template configuration
      const validation = await this.validateTemplateConfig(config);
      if (!validation.isValid) {
        throw new Error(`Template validation failed: ${validation.errors.join(', ')}`);
      }

      // Create template in database
      const template = await prisma.agentTemplate.create({
        data: {
          name: config.name,
          description: config.description,
          category: config.category,
          templateType: config.templateType,
          defaultRole: config.defaultRole,
          promptTemplate: config.promptTemplate,
          capabilities: config.capabilities,
          constraints: config.constraints,
          maxRetries: config.maxRetries ?? 3,
          timeout: config.timeout ?? 300,
          priority: config.priority || AgentPriority.MEDIUM,
          inputSchema: config.inputSchema,
          outputSchema: config.outputSchema,
          contextTemplate: config.contextTemplate,
          metadata: config.metadata,
          version: config.version || '1.0.0',
          status: config.status || AgentTemplateStatus.ACTIVE,
          isDefault: config.isDefault || false,
          tags: config.tags || [],
          createdBy
        }
      });

      logger.info({ templateId: template.id }, 'Template created successfully');
      return template.id;
    } catch (error) {
      logger.error({ err: error }, 'Failed to create template');
      throw error;
    }
  }

  /**
   * Generate agent prompt from template
   */
  static async generateAgentPrompt(
    templateId: string,
    context: PromptGenerationContext
  ): Promise<string> {
    logger.debug({ templateId }, 'Generating prompt from template');

    try {
      const template = await prisma.agentTemplate.findUnique({
        where: { id: templateId }
      });

      if (!template) {
        throw new Error(`Template not found: ${templateId}`);
      }

      return await this.generatePromptFromTemplate(template.promptTemplate, context.variables);
    } catch (error) {
      logger.error({ err: error, templateId }, 'Failed to generate prompt');
      throw error;
    }
  }

  /**
   * Get a single agent template by ID with validation
   */
  static async getTemplateById(templateId: string): Promise<any> {
    logger.debug({ templateId }, 'Getting template by ID');
    
    try {
      const template = await prisma.agentTemplate.findUnique({
        where: { id: templateId }
      });
      
      if (!template) {
        throw new Error(`Template not found: ${templateId}`);
      }
      
      // REFACTOR VALIDATION: Check for legacy structure
      if (template.metadata && typeof template.metadata === 'object') {
        const metadata = template.metadata as any;
        if (metadata.agentConfig) {
          logger.warn({ templateId: template.id, agentConfigKeys: Object.keys(metadata.agentConfig) }, 'Template has legacy metadata.agentConfig structure');
        }
      }
      
      return template;
    } catch (error) {
      logger.error({ err: error, templateId }, 'Failed to get template');
      throw error;
    }
  }

  /**
   * Get agent templates by category
   */
  static async getTemplatesByCategory(
    category: AgentCategory,
    includeInactive: boolean = false
  ): Promise<any[]> {
    logger.debug({ category }, 'Getting templates by category');

    try {
      const whereClause: any = { category };
      
      if (!includeInactive) {
        whereClause.status = AgentTemplateStatus.ACTIVE;
      }

      const templates = await prisma.agentTemplate.findMany({
        where: whereClause,
        orderBy: [
          { isDefault: 'desc' },
          { usageCount: 'desc' },
          { successRate: 'desc' },
          { name: 'asc' }
        ],
        take: 100,
      });

      logger.debug({ category, count: templates.length }, 'Templates fetched by category');
      return templates;
    } catch (error) {
      logger.error({ err: error, category }, 'Failed to get templates by category');
      throw error;
    }
  }

  /**
   * Get recommended templates for a task
   */
  static async getRecommendedTemplates(taskId: string, limit: number = 5): Promise<any[]> {
    logger.debug({ taskId, limit }, 'Getting recommended templates for task');

    try {
      const task = await prisma.task.findUnique({
        where: { id: taskId },
        include: {
          pov: true,
          phase: true
        }
      });

      if (!task) {
        throw new Error(`Task not found: ${taskId}`);
      }

      // b6: no template is ever recommended for an APPROVAL task (the attach would be refused).
      if (task.type === 'APPROVAL') return [];

      // Get compatible categories
      const compatibleCategories = this.getCompatibleCategories(task.type);

      // Find templates with high success rates in compatible categories
      const templates = await prisma.agentTemplate.findMany({
        where: {
          category: { in: compatibleCategories },
          status: AgentTemplateStatus.ACTIVE
        },
        orderBy: [
          { successRate: 'desc' },
          { usageCount: 'desc' },
          { isDefault: 'desc' }
        ],
        take: limit
      });

      logger.debug({ taskId, count: templates.length }, 'Recommended templates fetched');
      return templates;
    } catch (error) {
      logger.error({ err: error, taskId }, 'Failed to get recommended templates');
      throw error;
    }
  }

  /**
   * Update template performance metrics
   */
  static async updateTemplatePerformance(
    templateId: string,
    executionTime: number,
    success: boolean
  ): Promise<void> {
    logger.debug({ templateId, executionTime, success }, 'Updating template performance');

    try {
      // BC19/BC47 (2026-06-09): atomic running-average update — was an RR findUnique→recompute→update, the
      // hottest abort-storm site (every execution completion of same-template tasks serialized on one row).
      // The averages are now computed IN-SQL referencing the stored columns, so concurrent completions never
      // abort and never need retry. Behavior-equivalent to the prior JS for self-generated data; it intentionally
      // drops the JS `Math.round(totalExecutions*rate/100)` integer reconstruction (strictly more correct on
      // seeded/imported rows) — do NOT re-add the round(). `"usageCount"` on the RHS is the pre-increment value.
      // See transaction-atomicity-pattern.md / BC19.
      const successInc = success ? 1 : 0;
      const affected = await prisma.$executeRaw`
        UPDATE "agent_templates" SET
          "usageCount"  = "usageCount" + 1,
          "successRate" = ((COALESCE("successRate", 0) / 100.0 * "usageCount") + ${successInc}) / ("usageCount" + 1) * 100,
          "averageTime" = (COALESCE("averageTime", 0) * "usageCount" + ${executionTime}) / ("usageCount" + 1)
        WHERE id = ${templateId}`;
      if (affected === 0) {
        throw new Error(`Template not found: ${templateId}`);
      }

      logger.debug({ templateId }, 'Template performance updated');
    } catch (error) {
      logger.error({ err: error, templateId }, 'Failed to update template performance');
      throw error;
    }
  }

  // Private helper methods

  private static async validateTemplateConfig(config: AgentTemplateConfig): Promise<AgentTemplateValidation> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const suggestions: string[] = [];

    if (!config.name || config.name.trim().length === 0) {
      errors.push('Template name is required');
    }

    if (!config.defaultRole || config.defaultRole.trim().length === 0) {
      errors.push('Default role is required');
    }

    if (!config.promptTemplate || config.promptTemplate.trim().length === 0) {
      errors.push('Prompt template is required');
    }

    if (!config.capabilities || Object.keys(config.capabilities).length === 0) {
      warnings.push('No capabilities defined');
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings,
      suggestions,
      compatibilityScore: 100,
      performanceScore: 100
    };
  }

  private static async generatePromptFromTemplate(promptTemplate: string, variables: Record<string, any>): Promise<string> {
    // ✅ CRITICAL FIX: Use safe template application with injection prevention (Week 5 Task 1.3)

    // Flatten nested variables for compatibility
    const flattenedVariables = this.flattenVariables(variables);

    // Apply template with comprehensive security
    const application = applyTemplateSafe(promptTemplate, flattenedVariables, {
      strictMode: true,
      validateInjection: true,
      maxValueLength: 2000
    });

    if (!application.success) {
      logger.error({ errorCount: application.errors.length, warningCount: application.warnings.length, variableCount: Object.keys(variables).length }, 'Prompt injection blocked');

      throw new Error(
        `Template application blocked: ${application.errors.join(', ')}`
      );
    }

    if (application.warnings.length > 0) {
      logger.warn({ warningCount: application.warnings.length }, 'Template application produced warnings');
    }

    return application.result!;
  }

  /**
   * Flatten nested variables for template compatibility
   * Converts { user: { name: 'Alice' } } → { 'user.name': 'Alice' }
   */
  private static flattenVariables(obj: Record<string, any>, prefix: string = ''): Record<string, any> {
    const flattened: Record<string, any> = {};

    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;

      if (value && typeof value === 'object' && !Array.isArray(value)) {
        // Recursively flatten nested objects
        Object.assign(flattened, this.flattenVariables(value, fullKey));
      } else {
        flattened[fullKey] = value;
      }
    }

    return flattened;
  }

  private static getCompatibleCategories(taskType: string): AgentCategory[] {
    const categoryMap: Record<string, AgentCategory[]> = {
      'ACTION': [AgentCategory.GENERAL, AgentCategory.AUTOMATION],
      'DECISION': [AgentCategory.ANALYSIS, AgentCategory.GENERAL],
      'MILESTONE': [AgentCategory.MONITORING, AgentCategory.GENERAL],
      // AGENT-RELEASES-GATE-BY-EXECUTION b6 (2026-12-08): none — an APPROVAL task is never given an agent (the platform refuses it).
      // An empty array is truthy, so the GENERAL fallback below does not fire.
      'APPROVAL': [],
      'DOCUMENT': [AgentCategory.DOCUMENTATION, AgentCategory.GENERAL],
      'MCP_SERVICE': [AgentCategory.MCP_SERVICE, AgentCategory.GENERAL],
      'PIPELINE': [AgentCategory.AUTOMATION, AgentCategory.GENERAL],
      // Legacy mappings (pre-rationalization Apr 2026)
      'MCP_SERVICE_REGISTRATION': [AgentCategory.MCP_SERVICE, AgentCategory.GENERAL],
      'MCP_SERVICE_DISCOVERY': [AgentCategory.MCP_SERVICE, AgentCategory.GENERAL],
      'MCP_SERVICE_TEST': [AgentCategory.MCP_SERVICE, AgentCategory.GENERAL],
      'MCP_SERVICE_INTEGRATION': [AgentCategory.MCP_SERVICE, AgentCategory.GENERAL],
    };

    return categoryMap[taskType] || [AgentCategory.GENERAL];
  }

}

export default AgentTemplateService;
