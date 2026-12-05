import { Button, Pressable } from '../../ui';
import { Story } from '../parts';

const sizes = ['sm', 'md', 'lg'] as const;
const variants = ['filled', 'tinted', 'gray', 'plain', 'danger'] as const;

export default function ButtonDemo() {
  return (
    <>
      {sizes.map((size) => (
        <Story key={size} label={size}>
          {variants.map((variant) => <Button key={variant} variant={variant} size={size}>{variant}</Button>)}
          <Button size={size} icon="add">With icon</Button>
          <Button size={size} disabled>Disabled</Button>
          <Button size={size} variant="primary">primary</Button>
          <Button size={size} variant="secondary">secondary</Button>
          <Button size={size} variant="quiet">quiet</Button>
        </Story>
      ))}
      <Story label="Pressable"><Pressable>Row title as text</Pressable><Pressable link>Meeting name as a link</Pressable></Story>
      <Story label="focused"><div className="ds-focus ds-cases">{variants.map((variant) => <Button key={variant} variant={variant}>{variant}</Button>)}</div></Story>
    </>
  );
}
