import { describe, expect, it } from 'vitest';
import { classify, distinctNames, earlierUserText, namesInside, sentences, type TaskKind } from './classify';

// The desktop's tests (crates/core/src/route/classify.rs), case for case, less the two inputs the
// web app never has (tools and a reply schema supplied by a caller) and the language of code.
const kind = (text: string): TaskKind => classify({ text, studio: 'chat' }).kind;

describe('classifier', () => {
  it('recognises everyday requests', () => {
    expect(kind('hi there, how are you today?')).toBe('chat');
    expect(kind('Thanks, that helps a lot.')).toBe('chat');
    expect(kind('Write a short poem about autumn rain.')).toBe('create');
    expect(kind('Who wrote the novel Middlemarch?')).toBe('factual');
    expect(kind('When did the Berlin Wall fall?')).toBe('factual');
  });

  it('recognises quantitative and logical problems', () => {
    expect(kind('A shop sells pens at 3 for $4. How many dollars do 18 pens cost?')).toBe('math');
    expect(kind('What is 18.5% of 2,340?')).toBe('math');
    expect(kind('Calculate 17 * 23 + 4')).toBe('math');
    expect(kind('Ann is taller than Ben. Ben is taller than Cy. Dee is shorter than Cy. Who is the shortest, and who is exactly one place above them?')).toBe('reason');
  });

  it('recognises code requests', () => {
    expect(kind('Write a Python function that merges two sorted lists.')).toBe('code');
    expect(kind('Implement an LRU cache class in TypeScript')).toBe('code');
    expect(kind('Write two functions that encode and decode base32, and reply with nothing else.')).toBe('code');
    const buggy = 'This function returns the wrong result for empty lists, please fix it:\n```python\ndef mean(xs):\n    return sum(xs) / len(xs)\n```';
    expect(kind(buggy)).toBe('debug');
    expect(kind('What does this do?\n```js\nconst f = (a) => a.map(x => x * 2);\nconsole.log(f([1,2]));\n```')).toBe('code');
    expect(classify({ text: 'add retries to the fetch helper', studio: 'code' }).kind).toBe('code');
  });

  it('recognises formats and documents', () => {
    expect(kind('List three primary colours, one per line, in alphabetical order.')).toBe('instruct');
    expect(kind('Describe the ocean in exactly 12 words.')).toBe('instruct');
    // Two or more formatting rules decide it even when the content is numbers.
    expect(kind('Count from 1 to 12, one per line, writing every multiple of 3 as the word fizz. Output only the 12 lines.')).toBe('instruct');
    const c = classify({ text: 'Extract the name and date from this note and return only JSON: Met Dana on 3 May.', studio: 'chat' });
    expect(c.kind).toBe('extract');
    expect(c.wantsJson && c.onlyJson).toBe(true);
    expect(classify({ text: 'What does the contract say about termination?', hasDocuments: true, studio: 'research' }).kind).toBe('grounded');
    expect(classify({ text: 'Summarise the attached report', hasDocuments: true, studio: 'research' }).kind).toBe('summarize');
    const long = `${'The harbour town grew slowly over the decades. '.repeat(40)}\n\nAccording to the passage, what year did the harbour open?`;
    expect(kind(long)).toBe('grounded');
  });

  it('does not take stated problems for conversation', () => {
    const quantitative = [
      'A train leaves at 09:40 and the trip takes 2 hours 35 minutes. It runs 12 minutes late. At what time does it arrive?',
      'A tank holds 300 litres. A pump adds 25 litres a minute while a leak drains 5 litres a minute. How many minutes until it is full?',
      'Mia saves 15 dollars every week but spends 20 dollars every fourth week. Starting from zero, in which week does she first have 100 dollars?',
      'A frog is at the bottom of a 12 metre ditch. Every hour it jumps up 3 metres and slides back 1 metre. In which hour does it get out?',
      'Raj types 60 words a minute and has a 1,500 word essay to copy. He stops for 5 minutes after every 20 minutes of typing. How long does the whole job take?',
      'My son is 7 and my daughter is 4. In how many years will she be three quarters of his age?',
      '3 March 2024 was a Sunday. What day of the week was 1 June 2024?',
      'With a(1) = 2 and a(n) = 3a(n-1) - 1, what is a(6)?',
      'What is the least common multiple of 84 and 90?',
      'What is the 25th prime number?',
      'Solve 3x + 4 = 19 for x.',
    ];
    for (const text of quantitative) expect(kind(text), text).toBe('math');
    const logical = [
      'Four friends sit in a row. Ana is not at either end. Bo sits directly left of Cal. Dee sits at the right end. Who sits second from the left?',
      "Each of three jars is labelled wrongly: 'tea', 'coffee' and 'both'. You draw one bean from the jar labelled 'both' and it is coffee. What does the jar labelled 'tea' hold?",
      "Tom, Uma and Vik each own one pet: a cat, a dog or a fish. Tom is allergic to fur. Uma's pet barks. Which pet does Vik own?",
      'Nina is free on Tuesday and Friday. Omar is free on Monday, Tuesday and Thursday. Pia is free on Tuesday and Thursday. Which day suits all three?',
      'One of two guards always lies and the other always tells the truth. One door leads out and the other does not. You may ask one guard one question. What should you ask?',
    ];
    for (const text of logical) expect(kind(text), text).toBe('reason');
  });

  it('keeps everyday messages with some setup as conversation', () => {
    for (const text of [
      'I just moved to Leeds. The flat has two bedrooms. What should I buy first?',
      'My laptop is 4 years old and has 8 GB of RAM. Should I upgrade it or buy a new one?',
      'We have 3 kids aged 5, 8 and 11. Which board game would they all enjoy?',
      "I'm meeting Sam and Jo in London on Friday. Any tips for a relaxed evening?",
      'Thanks! That worked. What else can I try?',
      'Can you recommend a good book for a long flight?',
    ]) {
      expect(kind(text), text).toBe('chat');
    }
    expect(kind('Who painted the Mona Lisa?')).toBe('factual');
    expect(kind('Write a story about a lighthouse keeper who finds a message in a bottle.')).toBe('create');
  });

  const memo = (heading: string): string =>
    `${heading}\n${'The Harlow site shipped 4,210 orders in May, up from 3,980 in April, while returns held at two per cent. Staffing stayed at 31 people after two departures were replaced in the second week. '.repeat(14)}`;

  it('answers questions about a long text from it, even when it has a summary', () => {
    expect(kind(`Read the memo and answer the question.\n\n<memo>\n${memo('Summary')}\n</memo>\n\nQuestion: How many people worked at the Harlow site?`)).toBe('grounded');
    expect(kind(`${memo('Executive summary')}\n\nWhich month had more orders?`)).toBe('grounded');
    expect(kind(`${memo('## Key points')}\n\nBased on the notes above, list every figure that went up.`)).toBe('grounded');
    expect(kind(`${memo('Notes')}\n\nSummarise the memo above in three bullet points.`)).toBe('summarize');
    expect(kind(`Can you give me the gist of this?\n\n${memo('Notes')}`)).toBe('summarize');
    expect(kind(`TL;DR please:\n<memo>${memo('Summary')}</memo>`)).toBe('summarize');
  });

  const withEarlier = (text: string, earlier: string[]): TaskKind => classify({ text, studio: 'chat', earlier: earlierUserText(earlier) }).kind;

  it('reads questions that rest on earlier messages', () => {
    const shop = ['I bought 3 notebooks at $4 each for the kids.', 'Then I picked up a pen for $2 and a ruler for $1.50.'];
    expect(withEarlier('What is my total so far?', shop)).toBe('math');
    const flight = ['My flight leaves on Tuesday at 9am from Leeds.', 'The airline just told me it is delayed by one day, same time.'];
    expect(['reason', 'math']).toContain(withEarlier('Which day do I fly now?', flight));
    expect(withEarlier('What should I pack?', ["I'm planning a trip to Japan in April."])).toBe('chat');
    expect(withEarlier("Thanks, that's helpful!", shop)).toBe('chat');
  });

  it('keeps factual for questions about the world', () => {
    expect(kind("When is my mother's birthday?")).not.toBe('factual');
    expect(kind('Which day is my interview with Harlow Ltd?')).not.toBe('factual');
    expect(kind('Why did Marie Curie win the Nobel Prize in Literature?')).toBe('factual');
    expect(kind('How did the Roman Empire fall?')).toBe('factual');
  });

  it('answers a question about a short supplied passage from the passage', () => {
    const library =
      'Using only this passage, who founded the library? The Halden library opened in 1902 with 4,000 books. It moved to the old corn exchange in 1931 and was extended in 1988, when the reading room was added.';
    expect(kind(library)).toBe('grounded');
    const club =
      'According to the text below, how many members does the club have?\n\nThe Riverside Chess Club meets on Tuesdays and Thursdays. It was founded in 1974 and has 48 members, 12 of them juniors.';
    expect(kind(club)).toBe('grounded');
    expect(kind('Is the moon a planet? Answer in exactly two sentences, and do not use the letter q anywhere in either of them, please.')).toBe('instruct');
    expect(kind('Rewrite the text below in uppercase and replace every space with an underscore. Output only the result.\n\nthe quick brown fox jumps')).toBe('instruct');
    // Without a reference to supplied text, the same numbers make a problem to work out.
    expect(kind('A club has 48 members and 12 of them are juniors. How many members are not juniors?')).toBe('math');
  });

  it('splits sentences at full stops but not at decimals', () => {
    expect(sentences('Flour is sold in 1.5 kg bags. How many bags?')).toEqual(['Flour is sold in 1.5 kg bags.', 'How many bags?']);
    expect(sentences('One!\nTwo? three')).toEqual(['One!', 'Two?', 'three']);
    expect(namesInside('Nina is free on Tuesday and Friday.')).toBe(2);
    expect(distinctNames('Tom, Uma and Vik each own one pet. Tom is allergic to fur. The dog barks.')).toBe(3);
  });

  it('lets a short follow-up inherit the task', () => {
    expect(classify({ text: 'and in Rust?', studio: 'chat', previous: 'code' }).kind).toBe('code');
    expect(classify({ text: 'ok thanks', studio: 'chat', previous: null }).kind).toBe('chat');
  });
});
