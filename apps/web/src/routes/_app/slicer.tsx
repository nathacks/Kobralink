import { createFileRoute } from '@tanstack/react-router';
import { SlicerPage } from '@/components/slicer/slicer-page';

export const Route = createFileRoute('/_app/slicer')({ component: SlicerPage });
