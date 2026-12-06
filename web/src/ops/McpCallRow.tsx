import { useState } from 'react';
import { Icon } from '../ui/Icon';
import { IconButton, Tooltip } from '../ui';
import { pressable } from '../ui/util';
import { Code, Output } from '../ui/code/codeHighlight';
import { cite } from './mcpActions';
import { brief, type Call } from './mcpHelpers';

export function CallRow({ call }: { call: Call }) {
  const [open, setOpen] = useState(false);
  const state = !call.result ? 'wait' : call.result.isError ? 'bad' : 'ok';
  return (
    <div className={`mcp-call ${state} ${open ? 'open' : ''}`}>
      <div className="t" {...pressable(() => setOpen((v) => !v))}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} small />
        <span className="mono name">{call.tool}</span>
        <Tooltip text={brief(call.input)}>
          <span className="in">{brief(call.input)}</span>
        </Tooltip>
        <span className={`s ${state}`}>{state === 'wait' ? 'running' : state === 'bad' ? 'error' : 'ok'}</span>
        <IconButton
          icon="insert"
          className="mcp-insert"
          label="Add the result to chat"
          disabled={!call.result}
          onClick={(e) => {
            e.stopPropagation();
            void cite(call);
          }}
        />
      </div>
      {open && (
        <div className="r">
          <pre>
            <Code lang="json" text={JSON.stringify(call.input, null, 2)} />
          </pre>
          {call.result && (
            <pre className={call.result.isError ? 'bad' : ''}>
              {call.result.text ? <Output text={call.result.text} /> : '(no output)'}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
