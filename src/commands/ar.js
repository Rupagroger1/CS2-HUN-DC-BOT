const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');

const EURO_CURRENCY_CODE = '3';
const MARKET_SEARCH_URL = 'https://steamcommunity.com/market/search/render/';
const MARKET_PRICE_OVERVIEW_URL = 'https://steamcommunity.com/market/priceoverview/';
const MARKET_LISTING_URL = 'https://steamcommunity.com/market/listings/730/';
const STEAM_IMAGE_BASE = 'https://steamcommunity-a.akamaihd.net/economy/image/';

class SteamMarketError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'SteamMarketError';
    this.status = options.status ?? null;
    this.code = options.code ?? 'STEAM_MARKET_ERROR';
  }
}

function sanitizePrice(value) {
  if (!value || typeof value !== 'string') {
    return 'Nem elérhető';
  }
  return value.replace(/\s+/g, ' ').trim();
}

function buildImageUrl(iconPath) {
  if (!iconPath) {
    return null;
  }
  return `${STEAM_IMAGE_BASE}${iconPath}`;
}

function pickBestResult(results = [], query) {
  if (!Array.isArray(results) || !results.length) {
    return null;
  }

  const normalizedQuery = query.toLowerCase();

  const exact = results.find((entry) => entry?.hash_name?.toLowerCase() === normalizedQuery);
  if (exact) {
    return exact;
  }

  const contains = results.find((entry) => entry?.hash_name?.toLowerCase().includes(normalizedQuery));
  if (contains) {
    return contains;
  }

  return results[0];
}

async function searchMarket(query) {
  const url = `${MARKET_SEARCH_URL}?appid=730&norender=1&count=10&query=${encodeURIComponent(query)}`;

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CS2-HUN-DC-BOT/1.0',
    },
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new SteamMarketError('Rate limited by Steam.', {
        status: response.status,
        code: 'STEAM_MARKET_RATE_LIMIT',
      });
    }
    throw new SteamMarketError(`Steam keresési hiba: ${response.status}`, { status: response.status });
  }

  const data = await response.json();
  // A Steam most true-t ad vissza success kulcsban (nem 1-et), ezért itt engedjük mindkettőt.
  const success = data && (data.success === true || data.success === 1);
  if (!success || !Array.isArray(data.results)) {
    return [];
  }

  return data.results;
}

async function fetchPriceOverview(marketHashName) {
  const url = `${MARKET_PRICE_OVERVIEW_URL}?appid=730&currency=${EURO_CURRENCY_CODE}&market_hash_name=${encodeURIComponent(marketHashName)}`;

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CS2-HUN-DC-BOT/1.0',
    },
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new SteamMarketError('Rate limited by Steam.', {
        status: response.status,
        code: 'STEAM_MARKET_RATE_LIMIT',
      });
    }
    throw new SteamMarketError(`Steam ár lekérdezés hiba: ${response.status}`, { status: response.status });
  }

  const data = await response.json();
  if (!data?.success) {
    throw new SteamMarketError('A Steam árlekérés nem adott vissza adatot.', {
      status: response.status,
    });
  }
  return data;
}

async function tryDirectPriceLookup(query) {
  try {
    const priceData = await fetchPriceOverview(query);
    return {
      priceData,
      listingName: query,
      imageUrl: null,
      marketHashName: query,
      usedFallback: true,
    };
  } catch (error) {
    return null;
  }
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ar')
    .setNameLocalization('hu', 'ár')
    .setDescription('Lekéri egy CS2 skin aktuális Steam Marketplace árát.')
    .addStringOption((option) => option
      .setName('skin')
      .setDescription('Írd be a skin nevét vagy annak egy részletét.')
      .setRequired(true)),

  async execute(interaction) {
    const userQuery = interaction.options.getString('skin', true).trim();
    if (!userQuery) {
      await interaction.reply({
        content: 'Adj meg egy érvényes skin nevet!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    let marketMatch = null;
    let priceData = null;
    let imageUrl = null;
    let listingName = userQuery;
    let usedFallback = false;

    try {
      const searchResults = await searchMarket(userQuery);
      marketMatch = pickBestResult(searchResults, userQuery);
    } catch (error) {
      if (error instanceof SteamMarketError && error.status === 429) {
        const fallback = await tryDirectPriceLookup(userQuery);
        if (fallback) {
          priceData = fallback.priceData;
          listingName = fallback.listingName;
          imageUrl = fallback.imageUrl;
          usedFallback = true;
        } else {
          await interaction.editReply({
            content: 'Túl sok kérés érkezett a Steamhez. Várj pár percet, és próbáld újra a parancsot.',
          });
          return;
        }
      } else {
        await interaction.editReply({
          content: 'Nem sikerült lekérni a keresési találatokat a Steam piactérről. Próbáld meg később.',
        });
        return;
      }
    }

    if (!usedFallback) {
      if (!marketMatch) {
        const fallback = await tryDirectPriceLookup(userQuery);
        if (!fallback) {
          await interaction.editReply({
            content: 'Nem találtam a megadott névre hasonlító skint. Próbáld pontosítani a keresést.',
          });
          return;
        }
        priceData = fallback.priceData;
        listingName = fallback.listingName;
        imageUrl = fallback.imageUrl;
        marketMatch = { hash_name: fallback.marketHashName };
        usedFallback = true;
      } else {
        if (!marketMatch.hash_name) {
          await interaction.editReply({
            content: 'A keresési találat nem szolgáltatott érvényes azonosítót. Próbáld pontosítani a keresést.',
          });
          return;
        }
        try {
          priceData = await fetchPriceOverview(marketMatch.hash_name);
        } catch (error) {
          if (error instanceof SteamMarketError && error.status === 429) {
            const fallback = await tryDirectPriceLookup(userQuery);
            if (fallback) {
              priceData = fallback.priceData;
              listingName = fallback.listingName;
              imageUrl = fallback.imageUrl;
              usedFallback = true;
            } else {
              await interaction.editReply({
                content: 'Túl sok árlekérés érkezett. Várj pár percet és próbáld újra.',
              });
              return;
            }
          } else {
            await interaction.editReply({
              content: 'Megtaláltam a skint, de az árlekérés meghiúsult. Próbáld meg később.',
            });
            return;
          }
        }

        if (!usedFallback) {
          const iconPath = marketMatch.asset_description?.icon_url_large
            ?? marketMatch.asset_description?.icon_url
            ?? null;
          imageUrl = buildImageUrl(iconPath);
          listingName = marketMatch.name ?? marketMatch.hash_name ?? userQuery;
        }
      }
    }

    const lowestPrice = sanitizePrice(priceData.lowest_price);
    const medianPrice = sanitizePrice(priceData.median_price);
    const volume = priceData.volume ? priceData.volume.toString() : 'Nem elérhető';
    const hashName = marketMatch?.hash_name ?? listingName;

    const embed = new EmbedBuilder()
      .setColor(0x1b2838)
      .setTitle(listingName)
      .setURL(`${MARKET_LISTING_URL}${encodeURIComponent(hashName)}`)
      .setDescription('Aktuális árak a Steam Community Market adatai alapján.')
      .addFields(
        { name: 'Legalacsonyabb ár', value: lowestPrice, inline: true },
        { name: 'Medián ár', value: medianPrice, inline: true },
        { name: 'Napi forgalom', value: volume, inline: true },
      )
      .setFooter({
        text: usedFallback
          ? 'Valuta: EUR • Keresés nem volt pontos, fallback mód'
          : 'Valuta: EUR',
      })
      .setTimestamp(new Date());

    if (imageUrl) {
      embed.setThumbnail(imageUrl);
    }

    await interaction.editReply({
      embeds: [embed],
    });
  },
};
