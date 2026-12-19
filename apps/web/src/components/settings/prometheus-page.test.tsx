import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { m } from '@/lib/i18n';
import { Route } from '@/routes/_app/settings/prometheus';
import { renderWithProviders } from '@/test/render';
import dashboard from '../../../public/grafana-dashboard.json';

vi.mock('@/components/settings/mcp-card', () => ({ useApiUrl: () => 'http://kobra.test:7100/api/v1/metrics' }));
vi.mock('@/components/settings/api-keys-card', () => ({
    ApiKeysLink: () => null,
    CopyKeyButton: () => null,
    METRICS_PATH: '/api/v1/metrics',
    prometheusScrape: () => '',
}));

describe('Prometheus settings page', () => {
    it('offers the Grafana dashboard for download', async () => {
        const Page = Route.options.component as () => React.ReactNode;
        await renderWithProviders(<Page />);
        expect(screen.getByText(m.prometheus_grafana())).toBeTruthy();
        const link = screen.getByRole('link', { name: /kobralink-grafana\.json/ });
        expect(link.getAttribute('href')).toBe('/grafana-dashboard.json');
        expect(link.getAttribute('download')).toBe('kobralink-grafana.json');
        expect(dashboard.uid).toBe('kobralink');
    });
});
