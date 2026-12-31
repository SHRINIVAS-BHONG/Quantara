"""Maps Manifold's thousands of community tags onto a few readable domains."""

from collections import Counter

DOMAINS: dict[str, tuple[str, ...]] = {
    "AI & tech": ("ai", "openai", "llm", "llms", "gpt", "technology", "tech", "software", 
                  "anthropic", "google", "machine", "agi", "programming"),
    "Politics": ("politics", "election", "elections", "trump", "congress", "president", "senate",
                 "biden", "democrats", "republicans", "policy", "government"),
    "World": ("world", "geopolitics", "ukraine", "russia", "israel", "china", "iran", "war",
              "international", "europe", "gaza", "wars"),
    "Sports": ("sports", "nfl", "nba", "soccer", "football", "mlb", "tennis", "f1", "olympics",
               "chess", "baseball", "basketball", "hockey", "nhl"),
    "Economics": ("economics", "finance", "stocks", "stock", "crypto", "bitcoin", "fed", "economy",
                  "business", "inflation", "markets", "tariffs"),
    "Science": ("science", "space", "spacex", "health", "medicine", "climate", "physics",
                "biology", "weather", "mathematics", "math"),
    "Culture": ("entertainment", "movies", "music", "culture", "gaming", "games", "television",
                "celebrities", "film", "youtube"),
}  # fmt: skip
_LOOKUP = {word: domain for domain, words in DOMAINS.items() for word in words}


def domain_of(slugs: list[str]) -> str:
    """The domain most tags point to. Whole words only, so 'aid' is not 'ai'."""
    votes = Counter(
        domain for slug in slugs for domain in {_LOOKUP[w] for w in slug.split("-") if w in _LOOKUP}
    )
    return votes.most_common(1)[0][0] if votes else "Other"
