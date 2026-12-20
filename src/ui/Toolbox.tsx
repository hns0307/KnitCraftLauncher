import { useId, useRef, useState } from 'react';
import { createGradientText } from '../shared/tools/gradient.js';
import { MESSAGES } from '../shared/locales/messages.js';
import { WORKSPACE as W } from '../shared/locales/workspace.js';
import { PRODUCT } from '../shared/product.js';
import { Icon } from './Icon.js';

/** Local text editing and selectable JSON output. No clipboard access or persistence. */
export function Toolbox() {
  const id = useId();
  const output = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState<string>(PRODUCT.edition === 'campus' ? PRODUCT.name : W.defaultSample);
  const [start, setStart] = useState('#6ef1ad');
  const [end, setEnd] = useState('#8ab9ff');
  const result = createGradientText(text, start, end);
  const errors = { empty: 'toolboxEmpty', tooLong: 'toolboxTooLong', invalidColor: 'toolboxInvalidColor', invalidText: 'toolboxInvalidText' } as const;
  return <section className="panel toolbox-panel" aria-labelledby={id + '-title'}>
    <div className="section-heading">
      <h2 id={id + '-title'}><Icon name="palette" />{MESSAGES.toolboxTitle}</h2>
      <span className="tag">{MESSAGES.localToolsTitle}</span>
    </div>
    <p className="toolbox-hint">{MESSAGES.toolboxHint}</p>
    <label htmlFor={id + '-text'}>{MESSAGES.toolboxText}</label>
    <textarea id={id + '-text'} value={text} rows={3} maxLength={4096} aria-invalid={!result.ok}
      aria-describedby={id + '-limit'} onChange={event => { setText(event.target.value); }} />
    <p id={id + '-limit'} className="muted small">{MESSAGES.toolboxLimit}</p>
    <div className="toolbox-colors">
      <label htmlFor={id + '-start'}>{MESSAGES.toolboxStart}
        <span><input id={id + '-start'} type="color" value={start} onChange={event => { setStart(event.target.value); }} />
          <code>{start}</code></span></label>
      <label htmlFor={id + '-end'}>{MESSAGES.toolboxEnd}
        <span><input id={id + '-end'} type="color" value={end} onChange={event => { setEnd(event.target.value); }} />
          <code>{end}</code></span></label>
    </div>
    <div className="toolbox-result">
      <h3>{MESSAGES.toolboxPreview}</h3>
      {!result.ok ? <p className="form-error" role="status">{MESSAGES[errors[result.error]]}</p> :
        <div className="toolbox-preview" aria-label={MESSAGES.toolboxPreview}>
          <div>{result.characters.map((character, index) =>
            <span key={index} style={{ color: character.color }}>{character.text}</span>)}</div>
        </div>}
    </div>
    <label htmlFor={id + '-output'} className="output-caption">{MESSAGES.toolboxOutput}</label>
    <textarea ref={output} id={id + '-output'} className="toolbox-output" readOnly value={result.ok ? result.json : ''} rows={4}
      aria-describedby={id + '-format'} />
    <div className="toolbox-commands">
      <button className="secondary" disabled={!result.ok} onClick={() => { output.current?.focus(); output.current?.select(); }}>
        {MESSAGES.toolboxSelect}</button>
      <p id={id + '-format'} className="muted small">{MESSAGES.toolboxFormatHint}</p>
    </div>
  </section>;
}
