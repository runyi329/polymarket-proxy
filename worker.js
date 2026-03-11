/**
 * Polymarket API Proxy - Cloudflare Worker
 * 
 * 用途：代理 Polymarket Gamma API，供前端直接调用（绕过服务器网络限制）
 * 接口：GET /events?coin=BTC&limit=50
 *       GET /events?coin=ETH&limit=50
 *       GET /events?coin=SOL&limit=50
 * 
 * 改进：使用专属 tag_slug 接口（bitcoin/ethereum/solana），数据更完整
 */

const POLYMARKET_API = "https://gamma-api.polymarket.com";

// 每个币种对应的 Polymarket tag_slug
const COIN_TAG_SLUGS = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
};

// 允许调用的来源（你的 haoyouji 服务器域名）
// 设置为 * 表示允许所有来源，生产环境可以改为具体域名
const ALLOWED_ORIGINS = "*";

export default {
  async fetch(request, env, ctx) {
    // 处理 CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": ALLOWED_ORIGINS,
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;

    // 路由：GET /events
    if (pathname === "/events" && request.method === "GET") {
      const coin = (url.searchParams.get("coin") || "BTC").toUpperCase();
      const limit = Math.min(parseInt(url.searchParams.get("limit") || "50"), 100);

      if (!COIN_TAG_SLUGS[coin]) {
        return jsonResponse({ error: "coin must be BTC, ETH or SOL" }, 400);
      }

      try {
        const events = await fetchPolymarketEvents(coin, limit);
        return jsonResponse({ events, coin, count: events.length });
      } catch (err) {
        return jsonResponse({ error: err.message, events: [] }, 500);
      }
    }

    // 健康检查
    if (pathname === "/" || pathname === "/health") {
      return jsonResponse({
        status: "ok",
        service: "polymarket-proxy",
        supported_coins: Object.keys(COIN_TAG_SLUGS),
        time: new Date().toISOString(),
      });
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};

// 过滤规则：排除短线方向类和特殊事件类，只保留价格区间类和中长期预测类
// 排除的关键词（事件标题包含这些词则跳过）
const EXCLUDE_KEYWORDS = [
  "up or down",           // 短线涨跌方向（小时级）
  "nothing ever happens", // 特殊事件
  "satoshi move",         // 中本聪相关
  "replace sha-256",      // 技术事件
  "announce bankruptcy",  // 破产事件
  "unban bitcoin",        // 政策事件
  "sells any",            // 机构卖出
  "which companies",      // 公司破产列表
];

function shouldIncludeEvent(title) {
  const lower = (title || "").toLowerCase();
  return !EXCLUDE_KEYWORDS.some((kw) => lower.includes(kw));
}

async function fetchPolymarketEvents(coin, limit) {
  const tagSlug = COIN_TAG_SLUGS[coin];
  const results = [];

  // 使用专属 tag_slug 接口，直接拉取该币种的所有活跃事件
  const res = await fetch(
    `${POLYMARKET_API}/events?limit=${limit}&active=true&closed=false&order=volume&ascending=false&tag_slug=${tagSlug}`,
    {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; polymarket-proxy/1.0)",
        "Accept": "application/json",
      },
    }
  );

  if (!res.ok) {
    throw new Error(`Polymarket API returned ${res.status}`);
  }

  const data = await res.json();

  for (const event of data) {
    // 过滤不需要的事件类型
    if (!shouldIncludeEvent(event.title)) continue;

    const markets = event.markets || [];

    if (markets.length === 0) {
      // 没有 markets 的事件，直接用事件本身作为一条记录
      results.push({
        polymarketEventId: String(event.id),
        polymarketMarketId: String(event.id),
        coin,
        question: event.title || "",
        outcomes: ["Yes", "No"],
        outcomePrices: ["0.5", "0.5"],
        volume: String(event.volume || "0"),
        endDate: event.endDate || null,
        imageUrl: event.image || event.icon || null,
      });
    } else {
      for (const market of markets) {
        if (market.closed) continue;

        // 解析 outcomes 和 outcomePrices（可能是字符串或数组）
        let outcomes, outcomePrices;
        try {
          outcomes = typeof market.outcomes === "string"
            ? JSON.parse(market.outcomes)
            : market.outcomes || ["Yes", "No"];
          outcomePrices = typeof market.outcomePrices === "string"
            ? JSON.parse(market.outcomePrices)
            : market.outcomePrices || ["0.5", "0.5"];
        } catch {
          outcomes = ["Yes", "No"];
          outcomePrices = ["0.5", "0.5"];
        }

        results.push({
          polymarketEventId: String(event.id),
          polymarketMarketId: String(market.id),
          coin,
          question: market.question || event.title,
          outcomes,
          outcomePrices: outcomePrices.map(String),
          volume: String(market.volume || event.volume || "0"),
          endDate: market.endDate || event.endDate || null,
          imageUrl: market.image || market.icon || event.image || event.icon || null,
        });
      }
    }

    if (results.length >= limit) break;
  }

  return results;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": ALLOWED_ORIGINS,
      "Cache-Control": "public, max-age=120", // 缓存 2 分钟
    },
  });
}
