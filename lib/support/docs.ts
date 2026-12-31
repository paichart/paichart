/** The public documents a user needs, by what they want to do (owner, 2026-12-31). `test:get-started` checks that each one exists and is published. */
export const DOCS_BASE = 'https://github.com/paichart/paichart/blob/main/docs/';
export interface DocLink { title: string; about: string; href: string }
const doc = (file: string, title: string, about: string): DocLink => ({ title, about, href: DOCS_BASE + file });

export const DOC_GROUPS: Array<{ title: string; docs: DocLink[] }> = [
  { title: 'Start here', docs: [
    doc('HOW-IT-WORKS.md', 'How it works', 'What a pipeline does, in a few minutes.'),
    doc('walkthroughs/README.md', 'Walkthroughs', 'A guided tour for each domain, for a whole program and for a report.'),
    doc('FIRST-RUN.md', 'Your first run', 'See a finished run, then run the same example on your own install.'),
    doc('GLOSSARY.md', 'Glossary', 'Every term, in plain words.') ] },
  { title: 'Ask for a change', docs: [
    { title: 'Writing a ticket', about: 'What a ticket should say so that a program can start from it.', href: 'https://github.com/paichart/paichart-configs/blob/main/usecases/WRITING-A-TICKET.md' },
    doc('WRITING-A-SPEC.md', 'Writing a spec', 'The checklist for the two files a program needs.'),
    { title: 'Released examples', about: 'Real use cases to run as they are, or to copy.', href: 'https://github.com/paichart/paichart-configs/blob/main/usecases/README.md' },
    doc('PROGRAM-SHAPES.md', 'Program shapes', 'Which kind of program suits which change.') ] },
  { title: 'Run and approve', docs: [
    doc('OPERATING.md', 'Running a program', 'From the spec to a change package you apply.'),
    doc('GATES.md', 'Approvals', 'What to check before each approval, and how to apply a package.'),
    doc('READING-A-RUN.md', 'Reading a run', 'What is a measured fact, and what is an agent\'s judgement.'),
    doc('TROUBLESHOOTING-A-RUN.md', 'Troubleshooting a run', 'A run has stopped, or you cannot tell whether it has.') ] },
  { title: 'Connect your systems', docs: [
    doc('CONNECTING-YOUR-SERVICES.md', 'Your own services', 'Register a service and use it in a program.'),
    doc('NETWORK-SERVICE.md', 'Network devices', 'What pAIchart reads on them, and what it never does.'),
    doc('KUBERNETES-SERVICE.md', 'Kubernetes', 'What it reads in a cluster, and the drift check.'),
    doc('TERRAFORM-SERVICE.md', 'Terraform', 'How it works with your plan and your CI.'),
    doc('OBSERVABILITY-SERVICE.md', 'Observability', 'Prometheus, Grafana and OpenTelemetry.'),
    doc('SERVICENOW-SERVICE.md', 'ServiceNow', 'From a ticket to a change package and back (in development).'),
    doc('SNOWFLAKE-SERVICE.md', 'Snowflake', 'Ask questions of your own data, as yourself.') ] },
  { title: 'Why you can trust it', docs: [
    doc('SECURITY.md', 'Security', 'What protects a run, and what an agent can never do.'),
    doc('HOW-CHANGE-LEGS-STAY-ACCURATE.md', 'How a change stays accurate', 'The checks behind a change package.'),
    doc('HOW-REPORTS-STAY-ACCURATE.md', 'How a report stays accurate', 'Where a report\'s numbers come from.'),
    doc('KNOWN-LIMITATIONS.md', 'Known limitations', 'What pAIchart does not do yet.') ] },
  { title: 'Your own install', docs: [
    doc('INSTALL.md', 'Install', 'Set it up on your own machine.'),
    doc('RUNNING.md', 'Settings and roles', 'How to configure and run it.'),
    doc('CHANGELOG.md', 'What is new', 'Changes in each version.') ] },
];
