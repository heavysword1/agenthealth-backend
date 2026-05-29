const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

router.get('/', async (req, res) => {
  try {
    const q = req.query.q || 'cancer';
    const currentYear = new Date().getFullYear();
    const year = parseInt(req.query.year) || currentYear;
    const institution = req.query.institution || null;
    const limit = Math.min(parseInt(req.query.limit) || 10, 25);

    const cacheKey = `grants:${q}:${year}:${institution}:${limit}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const criteria = {
      fiscal_years: [year],
      advanced_text_search: {
        operator: 'and',
        search_field: 'all',
        search_text: q
      }
    };
    if (institution) criteria.org_names = [institution];

    const { data } = await axios.post(
      'https://api.reporter.nih.gov/v2/projects/search',
      { criteria, limit, offset: 0 },
      { timeout: 20000, headers: { 'Content-Type': 'application/json' } }
    );

    const results = data.results || [];
    const totalFunding = results.reduce((sum, g) => sum + (g.award_amount || 0), 0);

    const grants = results.map(g => ({
      project_id: g.project_num || g.appl_id,
      title: g.project_title,
      fiscal_year: g.fiscal_year,
      award_amount: g.award_amount,
      organization: g.organization?.org_name,
      pi_name: (g.principal_investigators || []).map(pi => `${pi.first_name} ${pi.last_name}`.trim()).join(', ') || null,
      abstract: g.abstract_text ? g.abstract_text.substring(0, 200) : null,
      activity_code: g.activity_code,
      study_section: g.study_section
    }));

    const result = {
      success: true,
      query: q,
      fiscal_year: year,
      total_grants: data.meta?.total || results.length,
      total_funding_usd: totalFunding,
      count: grants.length,
      grants,
      source: 'NIH Research Portfolio Online Reporting Tools (RePORTER)'
    };

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
