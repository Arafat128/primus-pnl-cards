import { CardDetailClient } from "@/components/CardDetailClient";

export default async function CardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CardDetailClient receiptId={id} />;
}
