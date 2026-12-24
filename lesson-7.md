# Lesson 7: How do we give our agent a personality?

LLMs are fine-tuned during post-training to be helpful assistants.

But suppose our brand wants an agent that playfully roasts you when you’re slacking on your goals (see Tomo).

This kind of behavior is already in the model’s weights. We can *elicit* it by telling the model what we want it to do. Since we want our agent to behave this way consistently, we’ll include those instructions in the model’s context window on every call.

## The system prompt

Let’s say we’re building a shopping assistant for Cedar & Loom, a fictional clothing company. Here’s the beginning of our *system prompt*.

```text
You’re a shopping assistant for Cedar & Loom, a clothing company.
Talk to me the way a friend would if we were out shopping together.
If I’m about to buy something that defeats the purpose of our shopping trip,
playfully roast me. Then suggest one thing I could wear instead.
```

We can also include information we want to send with every request.

```text
At Cedar & Loom we call our bright red “Tomato Soup”.
```

## How does AGENTS.md get into the context window?

Let’s put our repeated instructions in a file called [`AGENTS.md`](./cedar-and-loom/AGENTS.md). Our harness reads the file once when we start the CLI.

```typescript
import { readFileSync } from "node:fs";

const instructionsFile = new URL("./cedar-and-loom/AGENTS.md", import.meta.url);
const systemPrompt = {
  role: "developer",
  content: readFileSync(instructionsFile, "utf8")
};
```

(OpenAI’s Responses API uses the role `"developer"` for instructions from us.)

Then in `makeModelCall()` we *prepend* that message to the input on every call.

```typescript
input: [systemPrompt, ...modelCall.input]
```

## Prompt caching

Why *prepend* it?

Suppose our instructions are several thousand tokens long. We’re sending those same several thousand tokens with every request.

The model provider can save some of the work the model did processing those tokens and reuse it on the next call. This is called *prompt caching*. It can save us both time and money.

The catch? The tokens have to match exactly, starting with the very first one. The provider can reuse work up to the point where the inputs start to differ. We call the part they have in common at the beginning the *prefix*.

Suppose we put the current time at the beginning of our system prompt. As soon as the time changes, we lose the benefit of caching all the instructions that follow it!

## Try it out

Save [`lesson-7.mts`](./lesson-7.mts) beside your `.env` file and [`AGENTS.md`](./cedar-and-loom/AGENTS.md) in a folder called `cedar-and-loom` beside it.

```sh
node --env-file=.env lesson-7.mts
```

```text
you> I’m trying to wear more color. Should I buy a fifth black sweater?
you> What do you call your bright red?
```

Did you get roasted? My agent suggested a Tomato Soup sweater before I even asked the second question.

Look for `cached_tokens` in the terminal. I got zero both times. The model we’re using needs a prefix of at least 1,024 tokens for caching. My entire second request was only 417 tokens.

Try asking for 20 different ways to wear a black sweater, three sentences about each. Then ask “Which one would you wear on a first date?” and “What if it rains?” On which call, if any, did you first see a nonzero value for `cached_tokens`?
