import { useState } from 'react';
import { Icon } from '../../ui/Icon';
import { Pressable, TextField, Tooltip } from '../../ui';
import { useRecipes } from './Recipes';

export function AskBar({ placeholder, onAsk }: { placeholder: string; onAsk: (q: string) => boolean }) {
  const [q, setQ] = useState('');
  const submit = () => q.trim() && onAsk(q.trim()) && setQ('');
  const recipes = useRecipes(q, setQ);
  return (
    <div className="wk-ask">
      {recipes.menu}
      <div className="wk-ask-box">
        <Icon name="sparkle" />
        <TextField
          bare
          {...recipes.field}
          value={q}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => !recipes.onKeyDown(e) && e.key === 'Enter' && !e.nativeEvent.isComposing && submit()}
        />
        <Tooltip text="Ask in a new chat">
          <Pressable className="cp-send" aria-label="Ask" disabled={!q.trim()} onClick={submit}>
            <Icon name="arrow-up" />
          </Pressable>
        </Tooltip>
      </div>
    </div>
  );
}
