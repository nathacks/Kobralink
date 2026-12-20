import { createFileRoute } from '@tanstack/react-router';
import { SharePage } from '@/components/share/share-page';

export const Route = createFileRoute('/share/$token')({ component: Page });

function Page() {
    const { token } = Route.useParams();
    return <SharePage token={token} />;
}
