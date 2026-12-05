import { IconButton } from '../../ui';
import { Story } from '../parts';

export default function IconButtonDemo() {
  return (
    <>
      {(['sm', 'md'] as const).map((size) => (
        <Story key={size} label={size}>
          <IconButton icon="settings-gear" label="Default" size={size} />
          <IconButton icon="settings-gear" label="On" size={size} on />
          <IconButton icon="settings-gear" label="Disabled" size={size} disabled />
          <IconButton icon="refresh" label="Spin" size={size} spin />
          <IconButton icon="link-external" label="Link" size={size} href="https://example.com" />
        </Story>
      ))}
      <Story label="focused"><div className="ds-focus ds-cases"><IconButton icon="settings-gear" label="Button" /><IconButton icon="link-external" label="Link" href="https://example.com" /></div></Story>
    </>
  );
}
