const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

const COMMON_INDICATORS = {
  'WHOSIS_000001': 'Life expectancy at birth (years)',
  'NCD_BMI_30C': 'Prevalence of obesity among adults',
  'SA_0000001688': 'Total alcohol per capita consumption',
  'SDGPM25': 'Annual mean concentrations of fine particulate matter (PM2.5)'
};

async function searchIndicators(term) {
  const url = `https://ghoapi.azureedge.net/api/Indicator?%24filter=contains(IndicatorName,'${encodeURIComponent(term)}')`;
  const { data } = await axios.get(url, { timeout: 15000 });
  return (data.value || []).slice(0, 5);
}

router.get('/', async (req, res) => {
  try {
    let indicator = req.query.indicator || 'WHOSIS_000001';
    const country = req.query.country || null;
    const limit = parseInt(req.query.limit) || 10;

    // If indicator looks like a search term (not all uppercase code), search first
    const looksLikeCode = /^[A-Z0-9_]+$/.test(indicator);
    let indicatorName = COMMON_INDICATORS[indicator] || indicator;
    let resolvedIndicator = indicator;

    if (!looksLikeCode) {
      const cacheKey = `gho:search:${indicator}`;
      let matches = cache.get(cacheKey);
      if (!matches) {
        matches = await searchIndicators(indicator);
        cache.set(cacheKey, matches);
      }
      if (matches.length > 0) {
        resolvedIndicator = matches[0].IndicatorCode;
        indicatorName = matches[0].IndicatorName;
      }
    }

    const cacheKey = `gho:${resolvedIndicator}:${country}:${limit}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    let url;
    if (country) {
      url = `https://ghoapi.azureedge.net/api/${resolvedIndicator}?%24filter=SpatialDim+eq+'${country}'&%24top=${limit}`;
    } else {
      url = `https://ghoapi.azureedge.net/api/${resolvedIndicator}?%24top=${limit}`;
    }

    const { data } = await axios.get(url, { timeout: 15000 });
    const values = data.value || [];

    const mappedData = values.map(d => ({
      year: d.TimeDim,
      country: d.SpatialDim,
      value: d.NumericValue,
      unit: d.Unit || null
    }));

    const result = {
      success: true,
      indicator: resolvedIndicator,
      indicator_name: indicatorName,
      country: country || 'all',
      count: mappedData.length,
      data: mappedData,
      source: 'WHO Global Health Observatory'
    };

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
