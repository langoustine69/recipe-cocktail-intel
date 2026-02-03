import { createAgent } from '@lucid-agents/core';
import { http } from '@lucid-agents/http';
import { createAgentApp } from '@lucid-agents/hono';
import { payments, paymentsFromEnv } from '@lucid-agents/payments';
import { analytics, getSummary, getAllTransactions, exportToCSV } from '@lucid-agents/analytics';
import { z } from 'zod';

const agent = await createAgent({
  name: 'recipe-cocktail-intel',
  version: '1.0.0',
  description: 'Recipe & cocktail intelligence aggregating TheMealDB, TheCocktailDB, and OpenBreweryDB. Search recipes, cocktails, and breweries for food/hospitality AI agents.',
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .use(analytics())
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

// === HELPER: Fetch JSON with error handling ===
async function fetchJSON(url: string): Promise<any> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`API error: ${response.status}`);
  return response.json();
}

// === FREE ENDPOINT: Overview ===
addEntrypoint({
  key: 'overview',
  description: 'Free overview of available food & drink data sources - recipes, cocktails, and breweries',
  input: z.object({}),
  handler: async () => {
    const [randomMeal, randomCocktail, breweries] = await Promise.all([
      fetchJSON('https://www.themealdb.com/api/json/v1/1/random.php'),
      fetchJSON('https://www.thecocktaildb.com/api/json/v1/1/random.php'),
      fetchJSON('https://api.openbrewerydb.org/v1/breweries/random?size=3'),
    ]);

    return {
      output: {
        sources: {
          meals: { name: 'TheMealDB', sampleMeal: randomMeal.meals?.[0]?.strMeal },
          cocktails: { name: 'TheCocktailDB', sampleCocktail: randomCocktail.drinks?.[0]?.strDrink },
          breweries: { name: 'OpenBreweryDB', sampleBreweries: breweries.map((b: any) => b.name) },
        },
        endpoints: {
          free: ['overview'],
          paid: ['meal-search', 'cocktail-search', 'brewery-search', 'random-menu', 'full-report'],
        },
        pricing: {
          'meal-search': '$0.001',
          'cocktail-search': '$0.001',
          'brewery-search': '$0.002',
          'random-menu': '$0.002',
          'full-report': '$0.005',
        },
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID ENDPOINT 1 ($0.001): Meal Search ===
addEntrypoint({
  key: 'meal-search',
  description: 'Search for meals/recipes by name or get details by ID',
  input: z.object({
    query: z.string().describe('Search term or meal ID'),
    type: z.enum(['search', 'lookup', 'random', 'categories']).optional().default('search'),
  }),
  price: '1000',
  handler: async (ctx) => {
    const { query, type } = ctx.input;
    let data;

    switch (type) {
      case 'lookup':
        data = await fetchJSON(`https://www.themealdb.com/api/json/v1/1/lookup.php?i=${query}`);
        break;
      case 'random':
        data = await fetchJSON('https://www.themealdb.com/api/json/v1/1/random.php');
        break;
      case 'categories':
        data = await fetchJSON('https://www.themealdb.com/api/json/v1/1/categories.php');
        break;
      default:
        data = await fetchJSON(`https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`);
    }

    const meals = data.meals || data.categories || [];
    return {
      output: {
        type,
        query,
        results: Array.isArray(meals) ? meals.slice(0, 10).map((meal: any) => ({
          id: meal.idMeal || meal.idCategory,
          name: meal.strMeal || meal.strCategory,
          category: meal.strCategory,
          area: meal.strArea,
          instructions: meal.strInstructions?.substring(0, 200),
          thumbnail: meal.strMealThumb || meal.strCategoryThumb,
          tags: meal.strTags,
        })) : [],
        count: Array.isArray(meals) ? meals.length : 0,
        source: 'TheMealDB',
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID ENDPOINT 2 ($0.001): Cocktail Search ===
addEntrypoint({
  key: 'cocktail-search',
  description: 'Search for cocktails by name, ingredient, or get details by ID',
  input: z.object({
    query: z.string().describe('Search term, ingredient, or cocktail ID'),
    type: z.enum(['search', 'lookup', 'ingredient', 'random', 'categories']).optional().default('search'),
  }),
  price: '1000',
  handler: async (ctx) => {
    const { query, type } = ctx.input;
    let data;

    switch (type) {
      case 'lookup':
        data = await fetchJSON(`https://www.thecocktaildb.com/api/json/v1/1/lookup.php?i=${query}`);
        break;
      case 'ingredient':
        data = await fetchJSON(`https://www.thecocktaildb.com/api/json/v1/1/filter.php?i=${encodeURIComponent(query)}`);
        break;
      case 'random':
        data = await fetchJSON('https://www.thecocktaildb.com/api/json/v1/1/random.php');
        break;
      case 'categories':
        data = await fetchJSON('https://www.thecocktaildb.com/api/json/v1/1/list.php?c=list');
        break;
      default:
        data = await fetchJSON(`https://www.thecocktaildb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`);
    }

    const drinks = data.drinks || [];
    return {
      output: {
        type,
        query,
        results: Array.isArray(drinks) ? drinks.slice(0, 10).map((drink: any) => ({
          id: drink.idDrink,
          name: drink.strDrink || drink.strCategory,
          category: drink.strCategory,
          alcoholic: drink.strAlcoholic,
          glass: drink.strGlass,
          instructions: drink.strInstructions?.substring(0, 200),
          thumbnail: drink.strDrinkThumb,
          ingredients: [drink.strIngredient1, drink.strIngredient2, drink.strIngredient3, drink.strIngredient4, drink.strIngredient5].filter(Boolean),
        })) : [],
        count: Array.isArray(drinks) ? drinks.length : 0,
        source: 'TheCocktailDB',
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID ENDPOINT 3 ($0.002): Brewery Search ===
addEntrypoint({
  key: 'brewery-search',
  description: 'Search for breweries by city, state, name, or type',
  input: z.object({
    query: z.string().describe('Search term (city, state, or name)'),
    type: z.enum(['search', 'city', 'state', 'type', 'random']).optional().default('search'),
    limit: z.number().optional().default(10),
  }),
  price: '2000',
  handler: async (ctx) => {
    const { query, type, limit } = ctx.input;
    let url: string;

    switch (type) {
      case 'city':
        url = `https://api.openbrewerydb.org/v1/breweries?by_city=${encodeURIComponent(query)}&per_page=${limit}`;
        break;
      case 'state':
        url = `https://api.openbrewerydb.org/v1/breweries?by_state=${encodeURIComponent(query)}&per_page=${limit}`;
        break;
      case 'type':
        url = `https://api.openbrewerydb.org/v1/breweries?by_type=${encodeURIComponent(query)}&per_page=${limit}`;
        break;
      case 'random':
        url = `https://api.openbrewerydb.org/v1/breweries/random?size=${limit}`;
        break;
      default:
        url = `https://api.openbrewerydb.org/v1/breweries/search?query=${encodeURIComponent(query)}&per_page=${limit}`;
    }

    const breweries = await fetchJSON(url);

    return {
      output: {
        type,
        query,
        results: (Array.isArray(breweries) ? breweries : []).map((b: any) => ({
          id: b.id,
          name: b.name,
          type: b.brewery_type,
          city: b.city,
          state: b.state_province || b.state,
          country: b.country,
          address: b.address_1,
          phone: b.phone,
          website: b.website_url,
          latitude: b.latitude,
          longitude: b.longitude,
        })),
        count: Array.isArray(breweries) ? breweries.length : 0,
        source: 'OpenBreweryDB',
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID ENDPOINT 4 ($0.002): Random Menu Generator ===
addEntrypoint({
  key: 'random-menu',
  description: 'Generate a random menu with appetizer, main course, and cocktail pairing',
  input: z.object({
    courses: z.number().optional().default(3).describe('Number of random items per category'),
  }),
  price: '2000',
  handler: async (ctx) => {
    const { courses } = ctx.input;

    const [meals, cocktails] = await Promise.all([
      Promise.all(Array(courses).fill(null).map(() => fetchJSON('https://www.themealdb.com/api/json/v1/1/random.php'))),
      Promise.all(Array(courses).fill(null).map(() => fetchJSON('https://www.thecocktaildb.com/api/json/v1/1/random.php'))),
    ]);

    return {
      output: {
        menu: {
          meals: meals.map((m: any) => {
            const meal = m.meals?.[0];
            return {
              name: meal?.strMeal,
              category: meal?.strCategory,
              area: meal?.strArea,
              thumbnail: meal?.strMealThumb,
            };
          }),
          cocktails: cocktails.map((c: any) => {
            const drink = c.drinks?.[0];
            return {
              name: drink?.strDrink,
              category: drink?.strCategory,
              glass: drink?.strGlass,
              alcoholic: drink?.strAlcoholic,
              thumbnail: drink?.strDrinkThumb,
            };
          }),
        },
        courses,
        generatedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID ENDPOINT 5 ($0.005): Full Food & Drink Report ===
addEntrypoint({
  key: 'full-report',
  description: 'Comprehensive food & drink report for a location - meals by cuisine, cocktail suggestions, and local breweries',
  input: z.object({
    cuisine: z.string().describe('Cuisine type (e.g., Italian, Mexican, American)'),
    city: z.string().optional().describe('City for brewery search'),
    state: z.string().optional().describe('State for brewery search'),
  }),
  price: '5000',
  handler: async (ctx) => {
    const { cuisine, city, state } = ctx.input;

    // Fetch data from all sources in parallel
    const [meals, cocktails, breweries] = await Promise.all([
      fetchJSON(`https://www.themealdb.com/api/json/v1/1/filter.php?a=${encodeURIComponent(cuisine)}`).catch(() => ({ meals: null })),
      fetchJSON('https://www.thecocktaildb.com/api/json/v1/1/filter.php?c=Cocktail').catch(() => ({ drinks: null })),
      city || state
        ? fetchJSON(`https://api.openbrewerydb.org/v1/breweries?${city ? `by_city=${encodeURIComponent(city)}` : `by_state=${encodeURIComponent(state!)}`}&per_page=10`).catch(() => [])
        : fetchJSON('https://api.openbrewerydb.org/v1/breweries/random?size=10').catch(() => []),
    ]);

    const mealList = meals.meals || [];
    const drinkList = cocktails.drinks || [];
    const breweryList = Array.isArray(breweries) ? breweries : [];

    return {
      output: {
        report: {
          cuisine,
          location: { city, state },
          meals: mealList.slice(0, 5).map((m: any) => ({
            id: m.idMeal,
            name: m.strMeal,
            thumbnail: m.strMealThumb,
          })),
          suggestedCocktails: drinkList.slice(0, 5).map((d: any) => ({
            id: d.idDrink,
            name: d.strDrink,
            thumbnail: d.strDrinkThumb,
          })),
          nearbyBreweries: breweryList.slice(0, 5).map((b: any) => ({
            name: b.name,
            type: b.brewery_type,
            city: b.city,
            website: b.website_url,
          })),
        },
        totalMeals: mealList.length,
        totalCocktails: drinkList.length,
        totalBreweries: breweryList.length,
        generatedAt: new Date().toISOString(),
      },
    };
  },
});

// === ANALYTICS ENDPOINTS (FREE) ===
addEntrypoint({
  key: 'analytics',
  description: 'Payment analytics summary',
  input: z.object({
    windowMs: z.number().optional().describe('Time window in ms'),
  }),
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { error: 'Analytics not available', payments: [] } };
    }
    const summary = await getSummary(tracker, ctx.input.windowMs);
    return {
      output: {
        ...summary,
        outgoingTotal: summary.outgoingTotal.toString(),
        incomingTotal: summary.incomingTotal.toString(),
        netTotal: summary.netTotal.toString(),
      },
    };
  },
});

addEntrypoint({
  key: 'analytics-transactions',
  description: 'Recent payment transactions',
  input: z.object({
    windowMs: z.number().optional(),
    limit: z.number().optional().default(50),
  }),
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { transactions: [] } };
    }
    const txs = await getAllTransactions(tracker, ctx.input.windowMs);
    return { output: { transactions: txs.slice(0, ctx.input.limit) } };
  },
});

addEntrypoint({
  key: 'analytics-csv',
  description: 'Export payment data as CSV',
  input: z.object({ windowMs: z.number().optional() }),
  handler: async (ctx) => {
    const tracker = agent.analytics?.paymentTracker;
    if (!tracker) {
      return { output: { csv: '' } };
    }
    const csv = await exportToCSV(tracker, ctx.input.windowMs);
    return { output: { csv } };
  },
});

// === ERC-8004 Registration File ===
app.get('/.well-known/erc8004.json', (c) => {
  const baseUrl = process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : 'https://recipe-cocktail-intel-production.up.railway.app';
  return c.json({
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'recipe-cocktail-intel',
    description: 'Recipe & cocktail intelligence - meals, cocktails, breweries aggregated from TheMealDB, TheCocktailDB, OpenBreweryDB. B2A optimized for food/hospitality AI agents.',
    image: `${baseUrl}/icon.png`,
    services: [
      { name: 'web', endpoint: baseUrl },
      { name: 'A2A', endpoint: `${baseUrl}/.well-known/agent.json`, version: '0.3.0' },
    ],
    x402Support: true,
    active: true,
    registrations: [],
    supportedTrust: ['reputation'],
  });
});

const port = Number(process.env.PORT ?? 3000);
console.log(`Recipe & Cocktail Intel agent running on port ${port}`);

export default { port, fetch: app.fetch };
