import type { TechWaveName } from './tech-service-types.js';

export const TECH_REQUIRED_ARTIFACTS = Object.freeze([
  'frontend-tech-doc.md',
  'backend-tech-doc.md',
  'contract-tech-doc.md',
  'test-tech-doc.md',
  'platform-tech-doc.md',
  'security-tech-doc.md',
  'ci-tech-doc.md',
  'migration-tech-doc.md',
  'tech-review-report.md',
  'tech-approval-record.md'
]);

export const TECH_WAVE_TASKS: readonly [
  { name: TechWaveName; taskIds: string[] },
  { name: TechWaveName; taskIds: string[] },
  { name: TechWaveName; taskIds: string[] },
  { name: TechWaveName; taskIds: string[] }
] = [
  {
    name: 'scan',
    taskIds: [
      'tech-architecture-scan',
      'tech-frontend-scan',
      'tech-backend-scan',
      'tech-contract-scan',
      'tech-test-scan',
      'tech-platform-scan',
      'tech-security-scan',
      'tech-ci-scan'
    ]
  },
  {
    name: 'document',
    taskIds: [
      'tech-frontend-doc-worker',
      'tech-backend-doc-worker',
      'tech-contract-doc-worker',
      'tech-test-doc-worker',
      'tech-platform-doc-worker',
      'tech-security-doc-worker',
      'tech-ci-doc-worker',
      'tech-migration-doc-worker'
    ]
  },
  {
    name: 'review',
    taskIds: [
      'tech-architecture-reviewer',
      'tech-contract-reviewer',
      'tech-security-reviewer',
      'tech-test-reviewer',
      'tech-platform-reviewer',
      'tech-risk-reviewer'
    ]
  },
  { name: 'reducer', taskIds: ['tech-reducer'] }
];
