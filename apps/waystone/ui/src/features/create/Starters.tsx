// Create: starters that turn a few answers into a clear brief, and a refine bar that sends
// follow-up turns. Nothing here writes for the user; it composes the request, shows it, and
// sends it like any other message.

import { BookText, Briefcase, ChevronDown, Lightbulb, ListChecks, Presentation, Puzzle, ScrollText, type LucideIcon } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { Dialog, Menu, MenuItem } from '../../components/overlay';

interface Field {
  id: string;
  label: string;
  kind: 'text' | 'area' | 'select';
  placeholder?: string;
  options?: string[];
  required?: boolean;
  hint?: string;
  initial?: string;
}

interface Starter {
  id: string;
  title: string;
  blurb: string;
  icon: LucideIcon;
  fields: Field[];
  compose: (values: Record<string, string>) => string;
}

function lines(...parts: (string | false | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.trim() !== '').join('\n');
}

function item(label: string, value: string | undefined): string | false {
  return value && value.trim() ? `${label}: ${value.trim()}` : false;
}

const LENGTHS = ['Very short (about 150 words)', 'Short (about 400 words)', 'Medium (about 800 words)', 'Long (about 1,500 words)'];

const STARTERS: Starter[] = [
  {
    id: 'story',
    title: 'Story',
    blurb: 'A short piece of fiction from a premise.',
    icon: BookText,
    fields: [
      { id: 'premise', label: 'Premise', kind: 'area', required: true, placeholder: 'Who is it about, and what happens to them?' },
      { id: 'genre', label: 'Genre', kind: 'text', placeholder: 'For example: mystery, fable, science fiction' },
      { id: 'pov', label: 'Point of view', kind: 'select', options: ['First person', 'Third person, close', 'Third person, omniscient'], initial: 'Third person, close' },
      { id: 'tone', label: 'Tone', kind: 'text', placeholder: 'For example: dry, warm, tense' },
      { id: 'length', label: 'Length', kind: 'select', options: LENGTHS, initial: LENGTHS[1] },
    ],
    compose: (v) => lines('Write a short story.', '', item('Premise', v.premise), item('Genre', v.genre), item('Point of view', v.pov), item('Tone', v.tone), item('Length', v.length), '', 'Give it a title. Show, rather than explain, what the characters feel.'),
  },
  {
    id: 'brainstorm',
    title: 'Brainstorm',
    blurb: 'Many distinct ideas on one question.',
    icon: Lightbulb,
    fields: [
      { id: 'topic', label: 'What to think about', kind: 'area', required: true, placeholder: 'The question or problem to generate ideas for' },
      { id: 'count', label: 'How many ideas', kind: 'select', options: ['5', '10', '15', '20'], initial: '10' },
      { id: 'limits', label: 'Constraints', kind: 'text', placeholder: 'Budget, time, things to avoid' },
      { id: 'audience', label: 'Who it is for', kind: 'text' },
    ],
    compose: (v) =>
      lines(
        `Brainstorm ${v.count || '10'} ideas.`,
        '',
        item('Question', v.topic),
        item('Constraints', v.limits),
        item('For', v.audience),
        '',
        'Make the ideas clearly different from one another, not variations of one. Give each a short name and one or two sentences. Finish by naming the three you think are strongest and why.',
      ),
  },
  {
    id: 'outline',
    title: 'Outline or plan',
    blurb: 'A structure to work from, with steps.',
    icon: ListChecks,
    fields: [
      { id: 'goal', label: 'What the plan is for', kind: 'area', required: true, placeholder: 'What should exist or be true at the end?' },
      { id: 'kind', label: 'Kind', kind: 'select', options: ['Project plan', 'Essay or article outline', 'Study plan', 'Event plan'], initial: 'Project plan' },
      { id: 'time', label: 'Time available', kind: 'text', placeholder: 'For example: two weeks, three evenings' },
      { id: 'limits', label: 'Constraints', kind: 'text' },
    ],
    compose: (v) =>
      lines(
        `Draft a ${(v.kind || 'plan').toLowerCase()}.`,
        '',
        item('Goal', v.goal),
        item('Time available', v.time),
        item('Constraints', v.limits),
        '',
        'Use numbered sections with short steps under each. Put the steps in the order they should be done, note what each one depends on, and end with the risks most likely to cause a delay.',
      ),
  },
  {
    id: 'techdoc',
    title: 'Technical document',
    blurb: 'A README, design note or how-to.',
    icon: ScrollText,
    fields: [
      { id: 'subject', label: 'What it describes', kind: 'area', required: true, placeholder: 'The system, feature or procedure' },
      { id: 'kind', label: 'Kind', kind: 'select', options: ['README', 'Design note', 'How-to guide', 'API reference', 'Troubleshooting guide'], initial: 'How-to guide' },
      { id: 'reader', label: 'Reader', kind: 'text', placeholder: 'Who will read it, and what do they already know?' },
      { id: 'facts', label: 'Facts to include', kind: 'area', placeholder: 'Commands, names, versions, limits. The model will not know these unless you give them.', hint: 'Anything not written here may be invented. Give the specifics.' },
    ],
    compose: (v) =>
      lines(
        `Write a ${(v.kind || 'technical document').toLowerCase()}.`,
        '',
        item('Subject', v.subject),
        item('Reader', v.reader),
        item('Facts to use', v.facts),
        '',
        'Use Markdown headings, short paragraphs and code blocks for commands. Use only the facts given above; where a detail is missing, write "TODO" and say what is needed rather than inventing it.',
      ),
  },
  {
    id: 'business',
    title: 'Business idea',
    blurb: 'Shape an idea and test it on paper.',
    icon: Briefcase,
    fields: [
      { id: 'idea', label: 'The idea', kind: 'area', required: true, placeholder: 'What would you make or do, and for whom?' },
      { id: 'market', label: 'Where', kind: 'text', placeholder: 'Place, sector or community' },
      { id: 'means', label: 'What you have', kind: 'text', placeholder: 'Money, time, skills, contacts' },
    ],
    compose: (v) =>
      lines(
        'Help me develop a business idea.',
        '',
        item('Idea', v.idea),
        item('Where', v.market),
        item('What I have', v.means),
        '',
        'Cover: who has the problem and how they cope today, what would be offered, how it would make money, what it would cost to try, the three riskiest assumptions, and a cheap way to test each one. Do not state market sizes or figures as fact; say when a number is a guess that needs checking.',
      ),
  },
  {
    id: 'slides',
    title: 'Presentation outline',
    blurb: 'Slide by slide, with speaker notes.',
    icon: Presentation,
    fields: [
      { id: 'topic', label: 'Topic', kind: 'area', required: true },
      { id: 'audience', label: 'Audience', kind: 'text', placeholder: 'Who is in the room?' },
      { id: 'minutes', label: 'Length', kind: 'select', options: ['5 minutes', '10 minutes', '20 minutes', '45 minutes'], initial: '10 minutes' },
      { id: 'aim', label: 'What they should do or know afterwards', kind: 'text' },
    ],
    compose: (v) =>
      lines(
        'Outline a presentation.',
        '',
        item('Topic', v.topic),
        item('Audience', v.audience),
        item('Length', v.minutes),
        item('Aim', v.aim),
        '',
        'For each slide give a title, up to four short points, and one or two sentences of speaker notes. Choose a number of slides that fits the length. Start with why the topic matters to this audience and end with one clear next step.',
      ),
  },
  {
    id: 'problem',
    title: 'Structured problem-solving',
    blurb: 'Work a problem through, step by step.',
    icon: Puzzle,
    fields: [
      { id: 'problem', label: 'The problem', kind: 'area', required: true, placeholder: 'What is wrong, or what has to be decided?' },
      { id: 'known', label: 'What is known', kind: 'area', placeholder: 'Facts, numbers, what has been tried' },
      { id: 'limits', label: 'Constraints', kind: 'text' },
      { id: 'good', label: 'What a good outcome looks like', kind: 'text' },
    ],
    compose: (v) =>
      lines(
        'Work through this problem with me in a structured way.',
        '',
        item('Problem', v.problem),
        item('Known', v.known),
        item('Constraints', v.limits),
        item('A good outcome', v.good),
        '',
        'Proceed in these steps: restate the problem in one sentence; list what is known and what is missing; set out the options; weigh each against the constraints; recommend one and say what would change your mind. Keep assumptions separate from facts.',
      ),
  },
];

function StarterDialog({ starter, onClose, onSend }: { starter: Starter | null; onClose: () => void; onSend: (text: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [starterId, setStarterId] = useState<string | null>(null);
  const idBase = useId();
  if (starter && starter.id !== starterId) {
    // A different starter was opened: begin from its defaults.
    setStarterId(starter.id);
    setValues(Object.fromEntries(starter.fields.map((field) => [field.id, field.initial ?? ''])));
  }
  const request = useMemo(() => (starter ? starter.compose(values) : ''), [starter, values]);
  const ready = starter ? starter.fields.every((field) => !field.required || (values[field.id] ?? '').trim() !== '') : false;

  return (
    <Dialog
      open={starter !== null}
      onClose={onClose}
      title={starter?.title ?? ''}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!ready}
            onClick={() => {
              onSend(request);
              onClose();
              setStarterId(null);
            }}
          >
            Send this request
          </button>
        </>
      }
    >
      {starter && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          {starter.fields.map((field, i) => {
            const id = `${idBase}-${field.id}`;
            const value = values[field.id] ?? '';
            const set = (next: string) => setValues((prev) => ({ ...prev, [field.id]: next }));
            return (
              <div className="field" key={field.id}>
                <label className="field__label" htmlFor={id}>
                  {field.label}
                  {!field.required && <span className="field__optional"> (optional)</span>}
                </label>
                {field.kind === 'area' ? (
                  <textarea id={id} className="textarea" rows={3} value={value} placeholder={field.placeholder} onChange={(event) => set(event.target.value)} required={field.required} data-autofocus={i === 0 || undefined} aria-describedby={field.hint ? `${id}-hint` : undefined} />
                ) : field.kind === 'select' ? (
                  <select id={id} className="select" value={value} onChange={(event) => set(event.target.value)}>
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input id={id} className="input" value={value} placeholder={field.placeholder} onChange={(event) => set(event.target.value)} data-autofocus={i === 0 || undefined} />
                )}
                {field.hint && (
                  <p className="field__hint" id={`${id}-hint`}>
                    {field.hint}
                  </p>
                )}
              </div>
            );
          })}
          <details className="requestpreview">
            <summary>The request that will be sent</summary>
            <pre className="requestpreview__text" tabIndex={0}>
              {request}
            </pre>
          </details>
        </form>
      )}
    </Dialog>
  );
}

export function Starters({ onSend }: { onSend: (text: string) => void }) {
  const [open, setOpen] = useState<Starter | null>(null);
  return (
    <div className="starters">
      <h2 className="starters__title">What would you like to make?</h2>
      <p className="starters__lede">Pick a starting point and answer a few questions. Waystone turns them into a clear request, shows it to you, and sends it. You can also just write in the box below.</p>
      <ul className="starters__grid">
        {STARTERS.map((starter) => {
          const Icon = starter.icon;
          return (
            <li key={starter.id}>
              <button type="button" className="starter" onClick={() => setOpen(starter)}>
                <Icon className="icon icon--lg starter__icon" aria-hidden />
                <span className="starter__title">{starter.title}</span>
                <span className="starter__blurb">{starter.blurb}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <StarterDialog starter={open} onClose={() => setOpen(null)} onSend={onSend} />
    </div>
  );
}

const TONES: { label: string; request: string }[] = [
  { label: 'Warmer', request: 'Rewrite that in a warmer, more personal tone. Keep the content and roughly the same length.' },
  { label: 'More formal', request: 'Rewrite that in a more formal tone. Keep the content and roughly the same length.' },
  { label: 'Plainer', request: 'Rewrite that in plainer words: shorter sentences, no jargon. Keep the content.' },
  { label: 'More playful', request: 'Rewrite that in a lighter, more playful tone. Keep the content and roughly the same length.' },
  { label: 'More persuasive', request: 'Rewrite that to be more persuasive for its reader. Keep the facts exactly as they are.' },
];

/** Follow-up turns for the newest result. Each button sends a plain request the user can read in the thread. */
export function RefineBar({ onSend }: { onSend: (text: string) => void }) {
  return (
    <div className="refine" role="group" aria-label="Refine this result">
      <span className="refine__label">Refine</span>
      <button type="button" className="btn btn--sm" onClick={() => onSend('Make that shorter: about half the length. Keep the meaning and the tone.')}>
        Shorter
      </button>
      <button type="button" className="btn btn--sm" onClick={() => onSend('Make that longer and more detailed. Keep the structure and the tone.')}>
        Longer
      </button>
      <Menu
        label="Change the tone"
        trigger={(props) => (
          <button type="button" className="btn btn--sm" {...props}>
            Change tone
            <ChevronDown className="icon icon--sm" aria-hidden />
          </button>
        )}
      >
        {TONES.map((tone) => (
          <MenuItem key={tone.label} onSelect={() => onSend(tone.request)}>
            {tone.label}
          </MenuItem>
        ))}
      </Menu>
      <button type="button" className="btn btn--sm" onClick={() => onSend('Continue from where that stopped. Do not repeat what is already written.')}>
        Continue
      </button>
      <button type="button" className="btn btn--sm" onClick={() => onSend('Give me an alternative: the same brief, but a clearly different approach.')}>
        Alternative
      </button>
    </div>
  );
}
