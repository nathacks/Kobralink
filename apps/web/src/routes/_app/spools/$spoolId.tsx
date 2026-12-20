import { createFileRoute } from '@tanstack/react-router';
import { SpoolScanPage } from '@/components/spools/spool-scan-page';

export const Route = createFileRoute('/_app/spools/$spoolId')({ component: Page });

function Page() {
    const { spoolId } = Route.useParams();
    return <SpoolScanPage spoolId={spoolId} />;
}
