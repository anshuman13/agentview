import { Link, Text } from '../../../ui';
import { Story } from '../../parts';

export default function LinkDemo() {
  return (
    <>
      <Story label="default">
        <Link href="#spec">Open the spec</Link>
      </Story>
      <Story label="quiet">
        {/* biome-ignore lint/a11y/useValidAriaRole: role is the Text type style prop, not an ARIA role */}
        <Text role="meta">
          From{' '}
          <Link href="#kari" quiet>
            Kari's notes
          </Link>
        </Text>
      </Story>
      <Story label="external">
        <Link href="https://example.com" external>
          example.com
        </Link>
      </Story>
      <Story label="in running text">
        <Text>
          The plan is in <Link href="#spec">the spec</Link>, with the notes beside it.
        </Text>
      </Story>
      <Story label="focused">
        <div className="ds-focus">
          <Link href="#spec">Open the spec</Link>
        </div>
      </Story>
    </>
  );
}
