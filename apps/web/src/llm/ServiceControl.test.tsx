import type { LlmProviderView, LlmService } from '@spark-flow/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ServiceBadge, ServiceStrip, type ServiceControl } from './ServiceControl';

const since = new Date(Date.now() - 125_000).toISOString();
const control: ServiceControl = { ask: () => undefined, dialog: null, pending: false, error: null };
const strip = (service: LlmService, over: Partial<ServiceControl> = {}) =>
  renderToStaticMarkup(<ServiceStrip label="Qwen3.8" service={service} control={{ ...control, ...over }} />);
const provider = (service: LlmService): LlmProviderView => ({ id: 'qwen38', label: 'Qwen3.8', model: 'qwen3.8', vision: true, reachable: false, service });
const badge = (service: LlmService) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ServiceBadge provider={provider(service)} service={service} />
    </QueryClientProvider>,
  );

describe('LLM service controls', () => {
  it('shows each state of the node strip with the action it allows', () => {
    expect(strip({ state: 'stopped', since })).toContain('Qwen3.8 is not running');
    expect(strip({ state: 'stopped', since })).toContain('>Start it</button>');
    const starting = strip({ state: 'starting', since });
    expect(starting).toMatch(/Starting Qwen3\.8 · 2:0[5-7]/);
    expect(starting).toContain('>Stop</button>');
    expect(strip({ state: 'running', since })).toContain('>Stop</button>');
    expect(strip({ state: 'stopping', since })).not.toContain('<button');
    const failed = strip({ state: 'failed', since, error: 'The start command failed (exit 1)' });
    expect(failed).toContain('The start command failed (exit 1)');
    expect(failed).toContain('>Start it</button>');
    expect(strip({ state: 'stopped', since }, { error: 'Studio is running "Portrait"' })).toContain('Studio is running &quot;Portrait&quot;');
    expect(strip({ state: 'stopped', since }, { pending: true })).toContain('disabled=""');
  });

  it("shows the Models page's badge with Start or Stop, and why it failed", () => {
    expect(badge({ state: 'running', since })).toContain('Running');
    expect(badge({ state: 'running', since })).toContain('>Stop</button>');
    expect(badge({ state: 'stopped', since })).toContain('>Start</button>');
    expect(badge({ state: 'starting', since })).toMatch(/Starting · 2:0[5-7]/);
    expect(badge({ state: 'failed', since, error: 'Qwen3.8 did not answer within 35 min' })).toContain('did not answer within 35 min');
  });
});
