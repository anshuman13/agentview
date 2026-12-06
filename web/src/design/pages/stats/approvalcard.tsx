import { ApprovalCard } from '../../../ui';
import { Story } from '../../parts';

const none = () => undefined;

export default function ApprovalCardDemo() {
  return (
    <>
      <Story label="reply">
        <div className="ds-list">
          <ApprovalCard
            title="Reply in Slack"
            facts={[{ label: 'To', value: 'Kari · #design' }]}
            text="Yes, the review is on Thursday at 10. I will send the notes after."
            act="Send"
            onAct={none}
            onNotNow={none}
            onEdit={none}
          />
        </div>
      </Story>
      <Story label="create, with an error">
        <div className="ds-list">
          <ApprovalCard
            title="Meeting action"
            facts={[
              { label: 'Subject', value: 'Plan the launch' },
              { label: 'Attachment', value: 'notes.md' },
            ]}
            text="Create a task: share the launch plan with the team by Friday."
            act="Create"
            error="The hub is not reachable"
            onAct={none}
            onNotNow={none}
          />
        </div>
      </Story>
    </>
  );
}
