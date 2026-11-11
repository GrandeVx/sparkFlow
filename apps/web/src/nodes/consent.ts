import { withoutConsent } from '@spark-flow/core';
import type { NodeData } from '../flow/convert';

type Params = NodeData['params'];

// A Text to Speech node's consent to clone a voice is for one clip: `params.consent` holds that clip's path. Another
// clip, no clip, or a consent stored before it named its clip (`true`) is no consent.
export const consentGiven = (params: Params, clip: string | undefined): boolean =>
  clip !== undefined && params['consent'] === clip;

// The params with consent given for `clip`, or withdrawn.
export function withConsent(params: Params, clip: string, given: boolean): Params {
  const rest = withoutConsent(params);
  return given ? { ...rest, consent: clip } : rest;
}

// A copy of a node does not inherit its consent (core's withoutConsent, shared with the server's duplicate).
export { withoutConsent };
