import type { SliceJobDto, SliceProfileDto } from '@kobralink/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SliceProfilesCard } from '@/components/settings/slice-profiles-card';
import { m } from '@/lib/i18n';
import { renderWithProviders, testQueryClient } from '@/test/render';
import { profileLine, SliceDialog } from './slice-dialog';
import { SliceJobs } from './slice-jobs';

const mocks = vi.hoisted(() => ({
    slice: vi.fn(),
    dismiss: vi.fn(),
    importProfile: vi.fn(),
    profiles: vi.fn(),
    jobs: vi.fn(),
    status: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api')>();
    return { ...actual, api: { ...actual.api, slicer: { ...actual.api.slicer, ...mocks } } };
});

const PROFILE: SliceProfileDto = {
    id: 'p1',
    name: 'PLA standard',
    printerModel: 'Anycubic Kobra X',
    printerPreset: 'Anycubic Kobra X 0.4 nozzle',
    processPreset: '0.20mm Standard',
    filamentPresets: ['Anycubic PLA'],
    layerHeight: 0.2,
    infill: 15,
    supports: false,
    brim: true,
    createdAt: '2026-12-21T00:00:00.000Z',
};
const stl = new File(['solid x'], 'bracket.stl');
const project = new File(['zip'], 'part.3mf');

beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.slice.mockResolvedValue({});
    mocks.status.mockResolvedValue({ available: true, path: '/Applications/OrcaSlicer.app', version: '2.5.2' });
});

describe('slice dialog', () => {
    it('slices with the chosen profile and the changed settings', async () => {
        mocks.profiles.mockResolvedValue([PROFILE]);
        await renderWithProviders(<SliceDialog printerId="pr1" files={[stl]} />);
        await screen.findByText(profileLine(PROFILE));
        expect(screen.getByRole('switch', { name: m.slice_brim() }).getAttribute('aria-checked')).toBe('true');
        await userEvent.click(screen.getByRole('switch', { name: m.slice_supports() }));
        const infill = screen.getByLabelText(m.slice_infill());
        await userEvent.clear(infill);
        await userEvent.type(infill, '30');
        await userEvent.click(screen.getByRole('button', { name: m.slice_start() }));
        await waitFor(() =>
            expect(mocks.slice).toHaveBeenCalledWith(stl, {
                printerId: 'pr1',
                profileId: 'p1',
                overrides: { supports: true, infill: 30 },
            }),
        );
    });

    it('asks for a profile before slicing an STL', async () => {
        mocks.profiles.mockResolvedValue([]);
        await renderWithProviders(<SliceDialog printerId="pr1" files={[stl]} />);
        expect(await screen.findByText(m.slice_no_profile())).toBeTruthy();
        expect(screen.getByRole('link', { name: m.slice_open_settings() }).getAttribute('href')).toBe(
            '/settings/slicer#server-slicing',
        );
    });

    it('slices a 3MF with its own settings when there is no profile', async () => {
        mocks.profiles.mockResolvedValue([]);
        await renderWithProviders(<SliceDialog printerId="pr1" files={[project]} />);
        expect(await screen.findByText(m.slice_project_hint())).toBeTruthy();
        expect(screen.queryByRole('switch', { name: m.slice_supports() })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: m.slice_start() }));
        await waitFor(() =>
            expect(mocks.slice).toHaveBeenCalledWith(project, { printerId: 'pr1', profileId: null, overrides: {} }),
        );
    });
});

describe('slicing jobs', () => {
    it('shows running and failed jobs and lets the user dismiss a failure', async () => {
        const job = (state: SliceJobDto['state'], error: string | null = null): SliceJobDto => ({
            id: state,
            printerId: 'pr1',
            modelName: `${state}.stl`,
            profileName: 'PLA',
            state,
            error,
            fileIds: [],
            createdAt: '',
            finishedAt: null,
        });
        mocks.jobs.mockResolvedValue([job('slicing'), job('error', 'Model needs support'), job('done')]);
        mocks.dismiss.mockResolvedValue(undefined);
        await renderWithProviders(<SliceJobs printerId="pr1" />);
        expect(await screen.findByText(m.slice_state_slicing())).toBeTruthy();
        expect(screen.getByText('Model needs support')).toBeTruthy();
        expect(screen.queryByText('done.stl')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: m.common_close() }));
        expect(mocks.dismiss).toHaveBeenCalledWith('error');
    });
});

describe('slicing profiles card', () => {
    it('shows the OrcaSlicer status and imports a 3MF as a profile', async () => {
        mocks.profiles.mockResolvedValue([PROFILE]);
        mocks.importProfile.mockResolvedValue({ ...PROFILE, id: 'p2', name: 'PETG' });
        const qc = testQueryClient();
        qc.setQueryData(['session'], { user: { id: 'u1', email: 'a@b.c', name: 'A', role: 'operator' } });
        const { container } = await renderWithProviders(<SliceProfilesCard />, { queryClient: qc });
        expect(await screen.findByText(m.slice_status_found({ version: '2.5.2' }))).toBeTruthy();
        expect(screen.getByText('PLA standard')).toBeTruthy();
        const input = container.querySelector('input[type=file]') as HTMLInputElement;
        await userEvent.upload(input, project);
        await waitFor(() => expect(mocks.importProfile).toHaveBeenCalled());
        expect(mocks.importProfile.mock.calls[0][0]).toBe(project);
    });

    it('explains how to install OrcaSlicer when it is missing', async () => {
        mocks.status.mockResolvedValue({ available: false, path: null, version: null });
        mocks.profiles.mockResolvedValue([]);
        await renderWithProviders(<SliceProfilesCard />);
        expect(await screen.findByText(m.slice_status_missing())).toBeTruthy();
        expect(screen.getByText(m.slice_status_missing_hint())).toBeTruthy();
        expect(screen.queryByRole('button', { name: m.slice_profile_import() })).toBeNull();
    });
});
