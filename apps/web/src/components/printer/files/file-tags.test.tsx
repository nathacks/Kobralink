import type { GcodeFileDto } from '@kobralink/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { m } from '@/lib/i18n';
import { renderWithProviders } from '@/test/render';
import { FileTagsEditor, normalizeTag } from './file-tags-editor';
import { matchesSearch } from './files-card';

const mocks = vi.hoisted(() => ({ setTags: vi.fn() }));

vi.mock('@/lib/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api')>();
    return { ...actual, api: { ...actual.api, files: { ...actual.api.files, setTags: mocks.setTags } } };
});

const file = { id: 'f1', filename: 'bracket.gcode', tags: ['garage'] } as unknown as GcodeFileDto;

describe('file tags', () => {
    it('finds a file by its name or one of its tags', () => {
        const f = { filename: 'Bracket_PLA.gcode', tags: ['client-dupont', 'petg'] };
        expect(matchesSearch(f, '')).toBe(true);
        expect(matchesSearch(f, 'bracket')).toBe(true);
        expect(matchesSearch(f, '#dupont')).toBe(true);
        expect(matchesSearch(f, 'PETG')).toBe(true);
        expect(matchesSearch(f, 'abs')).toBe(false);
    });

    it('normalizes tags like the API does', () => {
        expect(normalizeTag('  #Garage ')).toBe('garage');
        expect(normalizeTag('x'.repeat(40))).toHaveLength(32);
    });

    it('adds, suggests and removes tags, then saves them', async () => {
        mocks.setTags.mockResolvedValue({ ...file, tags: [] });
        await renderWithProviders(<FileTagsEditor file={file} known={['garage', 'petg', 'proto']} />);
        const input = screen.getByLabelText(m.files_tags());
        await userEvent.type(input, 'Client{Enter}');
        await userEvent.type(input, 'p');
        await userEvent.click(screen.getByRole('button', { name: '#petg' }));
        expect(screen.queryByRole('button', { name: '#garage' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: m.files_tag_remove({ tag: 'garage' }) }));
        await userEvent.click(screen.getByRole('button', { name: m.common_save() }));
        await waitFor(() => expect(mocks.setTags).toHaveBeenCalledWith('f1', ['client', 'petg']));
    });
});
