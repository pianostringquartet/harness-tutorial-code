# Lesson 10: How do I find something when I don’t know what it’s called?

Just a moment ago we introduced a way for our harness to search over and retrieve private data. We used a simple form of search called lexical search, where we match keywords.

But lexical search isn’t always enough when we’re searching for a broader idea or we’ve forgotten the exact name of the thing we’re searching for.

Suppose I’m looking for “pants that will not look crumpled after a flight.”

Here’s an item in our [product catalogue](./cedar-and-loom/catalog.json) I’d be pretty happy to find.

```text
CL-2406   Matinee Trousers
Wrinkle-resistant dress trousers for travel. The pressed crease holds through hours of sitting.
```

I said “pants.” The description says “trousers.” I said “will not look crumpled.” The description says “wrinkle-resistant.” Even “flight” has become “travel.”

Sometimes we want a more sophisticated search that’s more about the *idea* of something. We call this *semantic search*.

## How does this mathematical similarity actually work?

Semantic search is possible because of *embeddings*. Embeddings are mathematical representations of things like words, sentences or whole product descriptions.

They’re fundamental to how LLMs themselves work. Suppose our tokenizer represents “pants” as a single token with the id `42`. (I’m making up the id.) One of the first things the LLM does is look up row `42` in a table. That row is a list of numbers, or a *vector*. The numbers in the table are learned during training.

For semantic search we’ll use a special *embedding model* that gives us a single vector for a whole piece of text. One way to train an embedding model is to show it pairs of texts that go together, like a question and a passage that answers it. We want it to put those two texts close together in the same coordinate space.

Suppose we only needed two coordinates. I’ll make up the numbers.

```text
Pants that need no ironing     (1,    0)
Matinee Trousers               (0.96, 0.28)
Alder Crewneck                 (0.28, 0.96)
```

Draw an arrow from the origin, `(0, 0)`, to each of those three points. The first arrow points due east. The second points a little north of east. The third points almost due north.

A vector has both magnitude and direction. For our search we’re interested in how similar the directions are. Let’s take the cosine of the angle between two arrows. If they point in exactly the same direction, the angle is 0° and its cosine is 1. If they’re at right angles to each other, it’s 0.

I made all three arrows one unit long, so to get the cosine we can just multiply the corresponding coordinates and add them up.

```text
Query and trousers    1 × 0.96 + 0 × 0.28 = 0.96
Query and sweater     1 × 0.28 + 0 × 0.96 = 0.28
```

That’s *cosine similarity*. The arrow for my query points in almost exactly the same direction as the arrow for the trousers.

## How do we search our catalogue?

Each embedding model creates its own map of the world and has its own special quirks. We’ll use OpenAI’s `text-embedding-3-small`. Each vector will have 1,536 coordinates.

Once we’ve created the embeddings for our clothing, we’ll want to store them so that we can search over them later on. Do we need a separate vector database like Turbopuffer? For twelve products, let’s just store the vectors locally in SQLite alongside the product ids.

We’ll want to create the embeddings and fill the database ahead of time, in a separate step we can repeat whenever we update our catalogue. We don’t want the first person who asks about a pair of pants to have to wait while we create embeddings for all our products.

Now when the model asks us to search our catalogue, we only need to create *one* new embedding, for the query. We’ll use the same embedding model we used for the products, calculate the cosine similarity between the query and each of our twelve products and hand back the rows with the highest scores.

(What if we had twelve million products? We could use an *approximate nearest neighbor* index, or ANN index, to look for nearby vectors without comparing the query with every single product. We might miss a close match.)

So that we can better understand semantic search, including its weaknesses, we’ll temporarily disable lexical search in `searchCatalog`.

## Now what do we embed?

The name? The full product description? The price? The whole row as one big blob of text?

Suppose I ask, “I think it was called Alder. Which one makes me easier for motorists to spot at dusk?”

We sell an Alder Crewneck and an Alder Wind Vest. The vest has a band of reflective tape across the back and over both shoulders.

I kept the query exactly the same and changed what I embedded for each product. Here’s what came up first each time.

```text
Name alone                             Alder Crewneck
Name, description, color, materials    Alder Wind Vest
Entire row as JSON                     Night Shift Running Jacket
```

When I included *more* information I actually got a worse result! The running jacket has reflective sleeves, but I’d remembered that the thing was called Alder.

Remember, we’re getting one vector for everything we send the embedding model. When we add the manufacturer, sizes, price, etc., we’re changing the direction of that one arrow.

A general guideline is to include properties a user might describe by meaning or by paraphrase. Here’s the text we’ll send to the embedding model for each product.

```javascript
[
  product.name,
  product.description,
  product.color,
  product.materials.join(", ")
].join("\n")
```

When do we need to recreate an embedding? Whenever one of the properties we’ve embedded changes. If we change the price of the vest, we can just update the price in our database. If we switch to a different embedding model, we’ll need to re-embed the whole catalogue.

## Try it out

Save [`lesson-10.mts`](./lesson-10.mts) beside your `.env` file. In the same directory, make a folder called `cedar-and-loom` and save [`AGENTS.md`](./cedar-and-loom/AGENTS.md) and [`catalog.json`](./cedar-and-loom/catalog.json) in it. You only need `OPENAI_API_KEY` for this exercise.

Run `--index` once before you start the CLI. This sends the twelve fictional product descriptions, names, colors and materials to OpenAI and saves the embeddings in SQLite.

```sh
npm install --no-save --package-lock=false --ignore-scripts sharp@0.35.3
node --env-file=.env lesson-10.mts --index
node --env-file=.env lesson-10.mts
```

Try these two searches, waiting for the first answer before sending the second.

```text
you> Search our catalogue for “Pants that need no ironing”.
you> Search our catalogue for “lightweight anorak under $60”.
```

Did the model search for the exact phrases in quotes? Look at the query and the first SKU in `search_result_queued` each time, even if the agent ends up recommending something else.

Using those exact phrases, I got the Matinee Trousers for the first query. For the second I got the $96 Breakwater Anorak, followed by the $54 Jetty Packable Anorak.

Embeddings are pretty good at finding similar concepts. But where in our calculation of cosine similarity did we ever check whether the price was less than $60?

Use one CLI at a time and keep `lesson-10.sqlite3` private. It contains your photos and conversation as well as the product embeddings.
