# Harness Tutorial Code

Build an agent harness from scratch, beginning with a single model API call.

## [Lesson 1 · Responding to a user message](https://chrisclampitt.work/ai-harness-from-first-principles/)

Download [lesson-1.mts](lesson-1.mts) and create a local `.env` file beside it.
Set `OPENAI_API_KEY` to your own API key in that file. Keep it private.

Run the lesson from that directory with a recent version of Node.js that supports TypeScript.

```sh
node --env-file=.env lesson-1.mts
```

Type a message at the `you>` prompt. Each request includes only the message you just typed. Press Ctrl+C to exit.
