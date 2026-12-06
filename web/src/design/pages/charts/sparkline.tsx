import { Inline, Sparkline, Text } from '../../../ui';
import { Story } from '../../parts';

export default function SparklineDemo() {
  return (
    <>
      <Story label="up">
        <Sparkline closes={[10, 11, 10.5, 12, 12.4, 13]} up />
      </Story>
      <Story label="down">
        <Sparkline closes={[13, 12.6, 12.8, 11.5, 11, 10.2]} up={false} />
      </Story>
      <Story label="unknown">
        <Sparkline closes={[10, 10.4, 10.1, 10.3]} up={null} />
      </Story>
      <Story label="in a row">
        <Inline gap="8">
          <Text>Alpha</Text>
          <Sparkline closes={[10, 11, 10.5, 12, 12.4, 13]} up />
        </Inline>
      </Story>
      <Story label="empty">
        <Sparkline closes={[]} up={null} />
      </Story>
    </>
  );
}
