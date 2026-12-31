'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { copyToClipboard } from '@/lib/utils/clipboard';

/** A copy button that also works on a plain http install, and says what happened. */
export function CopyText({ text, label, disabled }: { text: string; label: string; disabled?: boolean }) {
  const [said, setSaid] = useState('Copy');
  const copy = async () => { try { await copyToClipboard(text); setSaid('Copied'); } catch { setSaid('Select the text to copy it'); } setTimeout(() => setSaid('Copy'), 2500); };
  return <Button type="button" variant="outline" size="sm" onClick={copy} disabled={disabled} aria-label={`Copy: ${label}`}><span aria-live="polite">{said}</span></Button>;
}
