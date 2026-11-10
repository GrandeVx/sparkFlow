import { describe, expect, it } from 'vitest';
import { consentGiven, withConsent, withoutConsent } from './consent';

describe('voice consent', () => {
  it('is given only for the clip it names', () => {
    const given = withConsent({ ref_text: 'hi' }, 'uploads/a.wav', true);
    expect(given).toEqual({ ref_text: 'hi', consent: 'uploads/a.wav' });
    expect(consentGiven(given, 'uploads/a.wav')).toBe(true);
    expect(consentGiven(given, 'uploads/b.wav')).toBe(false);
    expect(consentGiven(given, undefined)).toBe(false);
    expect(consentGiven({ consent: true }, 'uploads/a.wav')).toBe(false);
  });

  it('is withdrawn by unticking and not copied', () => {
    expect(withConsent({ consent: 'uploads/a.wav', top_k: 3 }, 'uploads/a.wav', false)).toEqual({ top_k: 3 });
    expect(withoutConsent({ consent: 'uploads/a.wav', top_k: 3 })).toEqual({ top_k: 3 });
  });
});
