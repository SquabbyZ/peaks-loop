import type { CapabilityItem } from './recommendation-types.js';

/** Object-literal seed entries: the external-review capability family. */
export const foundationCapabilityItems: CapabilityItem[] = [
  {
    capabilityId: 'everything-claude-code.code-review-agent',
    sourceId: 'everything-claude-code',
    name: 'Code Review Agent',
    itemType: 'agent',
    category: 'code-review',
    workflows: ['code-refactor', 'development-complete'],
    audience: ['engineer'],
    riskLevel: 'low',
    inputContract: 'git-diff or changed-file summary',
    outputContract: 'review-report',
    fallback: {
      mode: 'built-in-review-checklist',
      qualityImpact: 'lower',
      nextAction: 'Use Peaks built-in code review checklist if the external agent is unavailable.'
    },
    presentation: {
      displayName: { en: 'Code Review Agent', 'zh-CN': '代码评审代理' },
      description: {
        en: 'Reviews code changes for quality, maintainability, tests, and risks.',
        'zh-CN': '用于在代码改动后检查质量、可维护性、测试和风险。'
      }
    }
  },
  {
    capabilityId: 'everything-claude-code.security-review-agent',
    sourceId: 'everything-claude-code',
    name: 'Security Review Agent',
    itemType: 'agent',
    category: 'security-review',
    workflows: ['code-refactor', 'development-complete'],
    audience: ['engineer'],
    riskLevel: 'medium',
    inputContract: 'git-diff or changed-file summary',
    outputContract: 'security-review-report',
    fallback: {
      mode: 'built-in-security-checklist',
      qualityImpact: 'lower',
      nextAction: 'Use Peaks built-in security checklist if the external agent is unavailable.'
    },
    presentation: {
      displayName: { en: 'Security Review Agent', 'zh-CN': '安全评审代理' },
      description: {
        en: 'Checks auth, user input, filesystem, external calls, and secret-handling risks.',
        'zh-CN': '检查认证、用户输入、文件系统、外部调用和密钥处理风险。'
      }
    }
  },
  {
    capabilityId: 'everything-claude-code.language-standards',
    sourceId: 'everything-claude-code',
    name: 'Language Coding Standards',
    itemType: 'rule',
    category: 'coding-standards',
    workflows: ['code-refactor', 'development-start', 'project-standards'],
    audience: ['engineer'],
    riskLevel: 'low',
    inputContract: 'project-language and existing project standards',
    outputContract: 'project-local rules baseline',
    fallback: {
      mode: 'peaks-built-in-standards',
      qualityImpact: 'same',
      nextAction: 'Use Peaks curated baseline and preserve existing project conventions.'
    },
    presentation: {
      displayName: { en: 'Language Coding Standards', 'zh-CN': '语言编码规范' },
      description: {
        en: 'Provides language coding standards for project-local Peaks rules.',
        'zh-CN': '为项目内 Peaks 规则提供语言编码规范来源。'
      }
    }
  },
  {
    capabilityId: 'everything-claude-code.code-review-guidance',
    sourceId: 'everything-claude-code',
    name: 'Code Review Guidance',
    itemType: 'rule',
    category: 'code-review',
    workflows: ['code-refactor', 'development-complete', 'project-standards'],
    audience: ['engineer', 'qa'],
    riskLevel: 'low',
    inputContract: 'project-local diff and test evidence',
    outputContract: 'code-review rules baseline',
    fallback: {
      mode: 'peaks-built-in-review-checklist',
      qualityImpact: 'same',
      nextAction: 'Use Peaks curated code review baseline if the external source is unavailable.'
    },
    presentation: {
      displayName: { en: 'Code Review Guidance', 'zh-CN': '代码评审指导' },
      description: {
        en: 'Provides review guidance for project-local Peaks rules and QA preflight.',
        'zh-CN': '为项目内 Peaks 规则和 QA preflight 提供代码评审指导。'
      }
    }
  },
  {
    capabilityId: 'everything-claude-code.security-review-guidance',
    sourceId: 'everything-claude-code',
    name: 'Security Review Guidance',
    itemType: 'rule',
    category: 'security-review',
    workflows: ['code-refactor', 'development-complete', 'project-standards'],
    audience: ['engineer', 'qa'],
    riskLevel: 'low',
    inputContract: 'project-local diff and sensitive-boundary summary',
    outputContract: 'security-review rules baseline',
    fallback: {
      mode: 'peaks-built-in-security-checklist',
      qualityImpact: 'same',
      nextAction: 'Use Peaks curated security baseline if the external source is unavailable.'
    },
    presentation: {
      displayName: { en: 'Security Review Guidance', 'zh-CN': '安全评审指导' },
      description: {
        en: 'Provides security review guidance for project-local Peaks rules and QA preflight.',
        'zh-CN': '为项目内 Peaks 规则和 QA preflight 提供安全评审指导。'
      }
    }
  },
  {
    capabilityId: 'context7.docs-lookup',
    sourceId: 'context7',
    name: 'Context7 Docs Lookup',
    itemType: 'mcp',
    category: 'docs-lookup',
    workflows: ['code-refactor', 'product-refactor', 'frontend-design'],
    audience: ['engineer', 'product'],
    riskLevel: 'low',
    inputContract: 'library or API documentation request',
    outputContract: 'documentation-summary',
    fallback: {
      mode: 'manual-docs-input',
      qualityImpact: 'lower',
      nextAction: 'Ask the user to provide the relevant documentation link or pasted excerpt.'
    },
    presentation: {
      displayName: { en: 'Documentation Lookup', 'zh-CN': '文档查询能力' },
      description: {
        en: 'Fetches current library and API documentation for implementation planning.',
        'zh-CN': '用于获取当前库和 API 文档，辅助实现规划。'
      }
    }
  }
];
