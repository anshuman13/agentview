import { Badge, Card, CardGrid } from '../../ui';

export default function CardDemo() {
  return (
    <CardGrid>
      <Card title="With cover" meta="2d ago" cover={<span className="ds-label">Cover</span>} />
      <Card title="Selected" meta="Sample" selected />
      <Card title="With extra content" meta="Sample"><Badge status="new" /></Card>
    </CardGrid>
  );
}
