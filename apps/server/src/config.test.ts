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

  it('takes a tailnet bind with every name the Spark is reached by, and the deploy paths', () => {
    const config = loadConfig({
      HOST: '100.64.0.7',
      PORT: '7880',
      ALLOWED_HOSTS: 'gx10-spark,100.64.0.7,gx10-spark.tail1234.ts.net',
      DATA_DIR: '/srv/ai/spark-flow/data',
      LLM_PROVIDERS_FILE: '/opt/ai/spark-flow/deploy/llm-providers.spark.json',
      WEB_DIR: '/opt/ai/spark-flow/apps/web/dist',
    });
    expect(config).toMatchObject({
      host: '100.64.0.7',
      port: 7880,
      allowedHosts: ['gx10-spark', '100.64.0.7', 'gx10-spark.tail1234.ts.net'],
      dataDir: '/srv/ai/spark-flow/data',
      webDir: '/opt/ai/spark-flow/apps/web/dist',
    });
    expect(loadConfig({}).webDir).toBeUndefined();
    expect(() => loadConfig({ PORT: 'x' })).toThrow(/Invalid environment/);
  });
});
