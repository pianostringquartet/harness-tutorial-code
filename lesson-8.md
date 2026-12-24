# Lesson 8: Can I show the agent what I’m wearing?

Users do more than just send text. They send images, videos, text files, etc.

Let’s upgrade our harness to actually “see” an image. We’ll need a multimodal model that supports vision. The one we’ve been using, `gpt-6-luna`, already does.

## How do I attach a photo?

Different chat platforms will give us the image in different ways. For now, let’s give our CLI a file path.

```text
you> /image my shirt.jpg
you> What color is this shirt?
```

The first line tells our gateway which file to attach to my next message. When I send my question, the gateway opens the file.

Why not just put the path in the queue? Suppose I move the file while the agent’s still answering an earlier question. By the time we get to my question, the path no longer works. Or worse, I’ve saved a different photo as `my shirt.jpg` and we show the model the wrong shirt.

That’s why we’ll want our own copy of the image. We’ll also want to normalize it. What if the user provides a 12 GB PNG? Let’s reject files that big and resize the photos we accept as needed.

We’ll let the gateway take a moment to prepare the photo. After all, the photo is part of the question. We save our copy in SQLite and queue the question with the image id in the same transaction.

## What do we send the model?

One user message with two parts. Here’s what it looks like in the Responses API, abbreviated.

```json
{
  "role": "user",
  "content": [
    { "type": "input_text", "text": "What color is this shirt?" },
    { "type": "input_image", "image_url": "data:image/jpeg;base64,..." }
  ]
}
```

(Our harness encodes the photo in Base64 and sends it along with the text in the same request.)

## Should we send the photo again?

Suppose tomorrow I ask, “What time is it?” If we keep sending the photo with our conversation history, the model might keep commenting on my shirt.

But suppose my original question was “What time is it, and what color is this shirt?” If the model asks us to check the clock, it’ll still need the photo on the second model call.

For now, let’s include the photo on every model call in the same *run*. On later runs we’ll send the text and a note that we’ve omitted the photo.

What if my very next question is “What color are the buttons?” We still have the photo in SQLite, but we’ve just left it out of the model’s context window!

Codex can keep the photo in context for follow-up questions. When Hermes rebuilds a conversation from its database, it can automatically reattach recent photos.

What if I ask two weeks later, “Remember that shirt I showed you? What color was it?” If we can find the message where the assistant said “bright red,” we may already have the answer. If I ask about the buttons and we never discussed them, we’d need to find my original message and use its `image_id` to look up the photo.

How do we find a particular message from two weeks ago? We’ll come back to that when we look at memory.

## Try it out

Save [`lesson-8.mts`](./lesson-8.mts) beside your `.env` file and keep [`cedar-and-loom/AGENTS.md`](./cedar-and-loom/AGENTS.md) from Lesson 7. You only need `OPENAI_API_KEY` for this exercise.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-8.mts
```

Pick a JPEG or PNG of a shirt with visible buttons. Try the two lines above with your own file path. Then ask, “What color are the buttons?”

Attach the photo again and repeat the question. Compare `images=0` and `images=1` in the `model_call_started` logs. Even if the model got the answer right both times, when could it actually see the buttons?

Keep `lesson-8.sqlite3` private. It contains your photos and conversation.
