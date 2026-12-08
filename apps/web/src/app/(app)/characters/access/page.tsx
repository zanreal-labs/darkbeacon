import { Suspense } from 'react';
import { HydrationBoundary } from '@tanstack/react-query';
import { meKey, providersKey } from '../../../../lib/session-keys';
import { getMe, getProviders, prefilled } from '../../../../server/api';
import { AccessPage } from '../../../../screens/AccessPage';
import { SignInRedirect } from '../../../../shell/Session';
import { SkeletonRows } from '../../../../ui';

export const metadata = { title: 'Access · Darkbeacon' };

/** `/characters/access?character=…&add=…&next=…`: what a character's EVE sign-in allows, granted in one go. */
export default function AccessRoute() {
  return (
    <Suspense fallback={<SkeletonRows count={5} />}>
      <Access />
    </Suspense>
  );
}

async function Access() {
  const me = await getMe();
  if (!me) return <SignInRedirect />;
  const providers = await getProviders();
  return (
    <HydrationBoundary
      state={prefilled([
        [meKey, me],
        [providersKey, providers],
      ])}
    >
      <AccessPage />
    </HydrationBoundary>
  );
}
