'use client';

import { GetStartedSteps, useGetStarted } from '@/components/get-started/GetStarted';

/** The Get started steps, always there: under Help in the profile menu, for whoever hid the panel or connects a second assistant. */
export default function GetStartedPage() {
  const { data } = useGetStarted();
  return (
    <div className="mx-auto max-w-4xl p-6">
      <h1 className="text-2xl font-bold text-foreground">Get started</h1>
      <p className="mb-6 text-muted-foreground">You use pAIchart by talking to your AI assistant. The web app shows the results: projects, reports, approvals and cost.</p>
      <GetStartedSteps status={data} />
    </div>
  );
}
