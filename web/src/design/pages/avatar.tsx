import { Avatar, Inline } from '../../ui';
import { Story } from '../parts';

const NAMES = ['Kari Nordmann', 'Ola Hansen', 'Ingrid Berg', 'Lars'];

export default function AvatarDemo() {
  return (
    <>
      {(['sm', 'md', 'lg'] as const).map((size) => (
        <Story key={size} label={size}>
          <Inline gap="8">
            {NAMES.map((n) => (
              <Avatar key={n} name={n} size={size} />
            ))}
          </Inline>
        </Story>
      ))}
      <Story label="picture">
        <Avatar name="AgentView" src="/apple-touch-icon.png" size="lg" />
      </Story>
    </>
  );
}
