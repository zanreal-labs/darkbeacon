'use client';

import { useEffect } from 'react';
import { continueGrant, nextStep, readChain, writeChain } from '../lib/grant';
import { toast } from '../ui';

/** The toast of a Grant access chain. */
export const GRANT_TOAST = 'grant-access';

/**
 * Back from an EVE sign-in that Grant access started: with characters left, a toast that stays
 * ("Grant access 2 of 3", Continue; its X ends the chain); after the last one, "Access granted";
 * after a refused sign-in, the chain ends (the page shows why).
 */
export function GrantProgress() {
  useEffect(() => {
    const chain = readChain();
    if (!chain) return;
    if (new URLSearchParams(window.location.search).has('auth_error')) {
      writeChain(null);
      return;
    }
    if (chain.left.length === 0) {
      writeChain(null);
      toast({
        id: GRANT_TOAST,
        title: chain.of === 1 ? 'Access granted' : `Access granted to ${chain.of} characters`,
        tone: 'success',
      });
      return;
    }
    toast({
      id: GRANT_TOAST,
      title: `Grant access ${nextStep(chain)} of ${chain.of}`,
      duration: Infinity,
      action: { label: 'Continue', onClick: continueGrant },
      onClose: () => writeChain(null),
    });
  }, []);
  return null;
}
