import { Story } from '../parts';

export default function FieldDemo() {
  return (
    <>
      <Story label="text input"><input aria-label="Text" /></Story>
      <Story label="with value"><input aria-label="Value" defaultValue="Sample value" /></Story>
      <Story label="placeholder"><input aria-label="Placeholder" placeholder="Placeholder" /></Story>
      <Story label="disabled"><input aria-label="Disabled" defaultValue="Disabled" disabled /></Story>
      <Story label="textarea"><textarea aria-label="Textarea" rows={3} defaultValue="Sample text" /></Story>
      <Story label="textarea placeholder"><textarea aria-label="Textarea placeholder" rows={3} placeholder="Placeholder" /></Story>
      <Story label="focused"><div className="ds-focus ds-cases"><input aria-label="Focused text" defaultValue="Text" /><textarea aria-label="Focused textarea" rows={3} defaultValue="Text" /><select aria-label="Focused select"><option>Option</option></select></div></Story>
    </>
  );
}
