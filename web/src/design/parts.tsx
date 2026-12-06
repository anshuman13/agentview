import type { ReactNode } from 'react';
import { SectionHeader } from '../ui';
import type { ComponentDoc } from './docs';

export function Story({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ds-story">
      <div className="ds-label">{label}</div>
      <div className="ds-cases">{children}</div>
    </div>
  );
}

export function PropsTable({ doc }: { doc: ComponentDoc }) {
  return (
    <table className="ds-props">
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          <th>Default</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {doc.props.map((p) => (
          <tr key={p.name}>
            <td>
              <code>{p.name}</code>
            </td>
            <td>
              <code>{p.type}</code>
            </td>
            <td>{p.default ? <code>{p.default}</code> : null}</td>
            <td>{p.description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DoDont({ good, bad }: { good: ReactNode; bad: ReactNode }) {
  return (
    <div className="ds-dodont">
      <figure className="ds-do">
        <div className="ds-dodont-body">{good}</div>
        <figcaption>Do</figcaption>
      </figure>
      <figure className="ds-dont">
        <div className="ds-dodont-body">{bad}</div>
        <figcaption>Don't</figcaption>
      </figure>
    </div>
  );
}

export function ComponentPage({ doc, demo }: { doc: ComponentDoc; demo: ReactNode }) {
  return (
    <article className="ds-article" data-page={doc.slug}>
      <h1 className="ds-title">{doc.name}</h1>
      <p className="ds-summary">{doc.summary}</p>
      <SectionHeader label="Demo" />
      <div className="ds-block">{demo}</div>
      <SectionHeader label="Props" />
      <PropsTable doc={doc} />
      <SectionHeader label="Do and don't" />
      <DoDont good={doc.do} bad={doc.dont} />
    </article>
  );
}
