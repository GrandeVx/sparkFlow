import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

describe('loadConfig', () => {
  it('derives allowed hosts from HOST unless it is a wildcard', () => {
    expect(loadConfig({ HOST: '100.64.0.7' }).allowedHosts).toEqual(['127.0.0.1', 'localhost', '100.64.0.7']);
    expect(loadConfig({ HOST: '0.0.0.0' }).allowedHosts).toEqual(['127.0.0.1', 'localhost']);
    expect(loadConfig({ ALLOWED_HOSTS: ' Spark , localhost,' }).allowedHosts).toEqual(['spark', 'localhost']);
  });

  it('accepts only plain http(s) Studio URLs', () => {
    expect(loadConfig({ STUDIO_URL: 'http://spark:7870/' }).studioUrl).toBe('http://spark:7870');
    expect(() => loadConfig({ STUDIO_URL: 'ftp://spark' })).toThrow();
    expect(() => loadConfig({ STUDIO_URL: 'http://spark/?a=1' })).toThrow();
    expect(() => loadConfig({ STUDIO_URL: 'http://spark/#x' })).toThrow();
  });
});
