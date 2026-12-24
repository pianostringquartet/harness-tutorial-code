# Lesson 9: How can our agent know about products we’ve never put online?

Now suppose that we want our harness to be familiar with some proprietary data from our company.

Earlier we saw how grounded search lets us find information that came into existence after the LLM finished training. But the grounded search tool we gave our model still relies on information that’s publicly available.

Our company’s secrets have never been online. Suppose, for example, that we haven’t published Cedar & Loom’s new product catalogue yet. How’s our shopping assistant going to answer a question like “Which of our anoraks folds into its own pouch? How much is it?”

## Retrieval-augmented generation

We could look up “anorak” in our product catalogue and give the model the descriptions and prices of the anoraks we found. Now it can read the descriptions, figure out which one I’m talking about and tell me how much it costs.

We call this *retrieval-augmented generation*, or *RAG*. We retrieve some information and include it in the model’s context window when we ask it to generate a response.

RAG is really more like a family of approaches. Suppose last year’s catalogue *was* online and even made it into the model’s training data. Does that mean the model can reliably tell me how much we charged for a particular anorak last year? Why not just look it up in last year’s catalogue?

Or suppose we wanted to search Sephora’s product catalogue. We could do a web search every time, but at some point it might be faster to keep our own copy.

Theoretically, if our product catalogue were small enough, we could inject all of it directly into the context window and wouldn’t need to worry about retrieval.

In fact, our [product catalogue](./cedar-and-loom/catalog.json) has twelve items in it. We could easily do that! But what if we had 120,000? At some point the catalogue won’t fit in the context window.

## Lexical search

We’ll start with the simplest kind of search, *keyword search*, aka *lexical search*.

We’ll have a SQLite database with one row for each item of clothing. Here’s one of those items as it appears in our catalogue.

```json
{
  "sku": "CL-2405",
  "name": "Jetty Packable Anorak",
  "description": "Lightweight hooded pullover for passing showers. Folds into its own front pouch.",
  "color": "Tomato Soup",
  "materials": ["nylon"],
  "sizes": ["XS", "S", "M", "L"],
  "priceUsd": 54,
  "manufacturer": "Cutbank Outerwear",
  "saleRegion": "US",
  "onSaleFrom": "2026-04-01"
}
```

When we search for “anorak,” we want to find an item whether the word “anorak” appears in the name or somewhere in the description. We’ll have SQLite search the SKU, name, description, color and materials.

What if we get a hundred results? We can have SQLite rank them and give us, say, the first five.

We’ll use a ranking formula called *BM25*. It gives more weight to words that are rare in the catalogue. It also takes into account how often a word appears in a particular row and how much text there is in that row.

For example, “anorak” appears exactly once in each of the two matching rows in our catalogue. The Jetty comes up first because there’s slightly less text in its row.

Here’s the query we’ll run against our full-text search table, `clothes`.

```sql
SELECT sku, name, description, priceUsd
FROM clothes
WHERE clothes MATCH 'anorak'
ORDER BY bm25(clothes), sku
LIMIT 5
```

## When do we do the search?

We could have our harness automatically look for the names of our products in every message the user sends us. But I don’t even know the name of the anorak I’m asking about.

Let’s allow our model to decide when to search our catalogue and what to search for. We’ll give it an asynchronous, non-blocking tool called `searchCatalog`. Searching twelve rows on our laptop is practically instantaneous, but what if we have to wait for a response from our company’s server?

Here’s a possible tool request for my original question, abbreviated.

```json
{
  "name": "searchCatalog",
  "arguments": "{\"query\":\"anorak\"}",
  "call_id": "call_1"
}
```

As soon as our harness starts the search, we’ll hand back “Started.” When the search finishes, we’ll put the result in our queue with the same `call_id`. When we get to that work item, we’ll include the matching rows in the next model call. Here they are, abbreviated.

```text
call_1   anorak

CL-2405   Jetty Packable Anorak   $54
Lightweight hooded pullover for passing showers. Folds into its own front pouch.

CL-2408   Breakwater Anorak       $96
Lightweight waterproof pullover with taped seams and an adjustable hood for sustained rain.
```

So it’s the Jetty Packable Anorak, and it costs $54. Notice that we didn’t have to figure out how to turn “folds into its own pouch” into a SQL query. We just had to get those two rows into the model’s context window.

## Try it out

Save [`lesson-9.mts`](./lesson-9.mts) beside your `.env` file. In the same directory, make a folder called `cedar-and-loom` and save [`AGENTS.md`](./cedar-and-loom/AGENTS.md) and [`catalog.json`](./cedar-and-loom/catalog.json) in it. You only need `OPENAI_API_KEY` for this exercise.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-9.mts
```

```text
you> Which of our anoraks folds into its own pouch? How much is it?
```

Look at the query in `search_result_queued`. What did the model actually ask us to search for? Did it just ask for “anorak”?

Once you’ve got the answer, ask a follow-up question.

```text
you> I’m going to be out in the rain all afternoon. Is the other one worth the extra money?
```

Did the model ask us to search again? If we gave it both rows the first time, what does it already have in its conversation history?

Which words in the two descriptions would make you consider spending the extra $42?

Use one CLI at a time and keep `lesson-9.sqlite3` private. It contains your photos and conversation.
