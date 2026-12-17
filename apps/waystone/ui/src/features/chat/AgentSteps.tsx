// What the coding assistant did, step by step: each tool call with what it said first,
// what the tool returned, and whether the user was asked.

import { Check, FileText, GitBranch, ListTree, Search, SquarePen, Terminal, Wrench, X } from 'lucide-react';
import type { AgentStep } from '../../api/types';
import type { LiveStep } from '../../state/turn';

export interface StepView {
  tool: string;
  args: string;
  result: string | null;
  /** Null while running, or when the stream did not say. */
  ok: boolean | null;
  approval: 'pending' | 'auto' | 'allowed' | 'denied' | 'withdrawn' | null;
  said: string;
  activity: string | null;
}

export function storedSteps(steps: AgentStep[]): StepView[] {
  return steps.map((step) => ({ tool: step.tool, args: step.arguments, result: step.result, ok: step.ok, approval: step.approval, said: step.said ?? '', activity: null }));
}

export function liveSteps(steps: LiveStep[]): StepView[] {
  return steps.map((step) => ({
    tool: step.name,
    args: step.arguments,
    result: step.result,
    ok: null,
    approval: step.approval === 'allow' || step.approval === 'allow_always' ? 'allowed' : step.approval === 'deny' ? 'denied' : step.approval,
    said: step.said,
    activity: step.activity,
  }));
}

function parseArgs(args: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(args);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** A short past-tense line for a finished step, from the tool's own arguments. */
export function stepTitle(tool: string, args: string): string {
  const a = parseArgs(args);
  const path = str(a.path) || str(a.file) || str(a.filename);
  switch (tool) {
    case 'list_files':
      return path && path !== '.' ? `Listed ${path}` : 'Listed the files in the workspace';
    case 'read_file':
      return path ? `Read ${path}` : 'Read a file';
    case 'search':
      return `Searched for “${clip(str(a.query) || str(a.pattern) || str(a.text), 48)}”`;
    case 'edit_file':
      return path ? `Edited ${path}` : 'Edited a file';
    case 'write_file':
      return path ? `Wrote ${path}` : 'Wrote a file';
    case 'run':
      return `Ran ${clip(str(a.command) || str(a.cmd) || 'a command', 72)}`;
    case 'git_diff':
      return 'Checked the uncommitted changes';
    case 'calculator':
      return `Calculated ${clip(str(a.expression) || str(a.expr), 60)}`;
    case 'write_tests':
      return 'Wrote tests from your request, without looking at the code';
    case 'write_version':
      return a.version && a.of ? `Wrote version ${String(a.version)} of ${String(a.of)} to compare` : 'Wrote another version to compare';
    case 'write_program':
      return 'Wrote a program to work the answer out a second way';
    default:
      return tool.replace(/_/g, ' ');
  }
}

function ToolIcon({ tool }: { tool: string }) {
  const props = { className: 'icon icon--sm', 'aria-hidden': true } as const;
  switch (tool) {
    case 'list_files':
      return <ListTree {...props} />;
    case 'read_file':
      return <FileText {...props} />;
    case 'search':
      return <Search {...props} />;
    case 'edit_file':
    case 'write_file':
      return <SquarePen {...props} />;
    case 'run':
      return <Terminal {...props} />;
    case 'git_diff':
      return <GitBranch {...props} />;
    default:
      return <Wrench {...props} />;
  }
}

const APPROVAL_TEXT: Record<NonNullable<StepView['approval']>, string> = {
  pending: 'Waiting for your decision',
  auto: 'Allowed by your settings for this folder',
  allowed: 'You allowed it',
  denied: 'You denied it',
  withdrawn: 'Withdrawn when the task was stopped',
};

function prettyArgs(args: string): string {
  try {
    return JSON.stringify(JSON.parse(args), null, 2);
  } catch {
    return args;
  }
}

const RESULT_LIMIT = 6000;

export function AgentSteps({ steps, live }: { steps: StepView[]; live?: boolean }) {
  if (steps.length === 0) return null;
  return (
    <ol className="steps" aria-label="Steps the assistant took">
      {steps.map((step, i) => {
        const running = live === true && step.result === null && step.approval !== 'denied' && step.approval !== 'withdrawn';
        const failed = step.ok === false || step.approval === 'denied';
        const title = running && step.activity ? step.activity : stepTitle(step.tool, step.args);
        const result = step.result ?? '';
        return (
          <li key={i} className={`step${failed ? ' step--failed' : ''}${running ? ' step--running' : ''}`}>
            {step.said && <p className="step__said">{step.said}</p>}
            <details className="step__box">
              <summary className="step__head">
                <ToolIcon tool={step.tool} />
                <span className="step__title">{title}</span>
                {step.approval && <span className={`badge ${step.approval === 'denied' ? 'badge--danger' : step.approval === 'pending' ? 'badge--ochre' : 'badge--outline'}`}>{APPROVAL_TEXT[step.approval]}</span>}
                <span className="step__state">
                  {running ? (
                    <>
                      <span className="spinner" aria-hidden />
                      <span className="sr-only">in progress</span>
                    </>
                  ) : failed ? (
                    <>
                      <X className="icon icon--sm" aria-hidden />
                      <span className="sr-only">failed</span>
                    </>
                  ) : step.ok === true ? (
                    <>
                      <Check className="icon icon--sm" aria-hidden />
                      <span className="sr-only">done</span>
                    </>
                  ) : null}
                </span>
              </summary>
              <div className="step__body">
                {step.args && step.args !== '{}' && (
                  <>
                    <div className="step__label">Asked for</div>
                    <pre className="step__pre" tabIndex={0}>
                      {prettyArgs(step.args)}
                    </pre>
                  </>
                )}
                <div className="step__label">Returned</div>
                {step.result === null ? (
                  <p className="step__none">{running ? 'Not finished yet.' : 'Nothing was returned.'}</p>
                ) : (
                  <pre className="step__pre" tabIndex={0}>
                    {result.length > RESULT_LIMIT ? `${result.slice(0, RESULT_LIMIT)}\n… (${result.length - RESULT_LIMIT} more characters not shown)` : result || '(empty)'}
                  </pre>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
