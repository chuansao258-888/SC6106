import { InvoiceDetail } from "./detail";

// params is awaited here so the client view takes a plain string (Next 16
// cacheComponents forbids useParams() during prerendering).
export const instant = false; // id-driven route: it never prerenders

export default async function InvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <InvoiceDetail id={id} />;
}
