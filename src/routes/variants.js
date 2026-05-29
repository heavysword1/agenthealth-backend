const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

const NCBI_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

router.get('/', async (req, res) => {
  try {
    const gene = req.query.gene || 'BRCA1';
    const significance = req.query.significance || 'pathogenic';
    const limit = Math.min(parseInt(req.query.limit) || 10, 25);

    const cacheKey = `variants:${gene}:${significance}:${limit}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const searchTerm = `${gene}[gene]+AND+${significance}[clnsig]`;

    // Step 1: esearch
    const searchUrl = `${NCBI_BASE}/esearch.fcgi?db=clinvar&term=${searchTerm}&retmax=${limit}&retmode=json`;
    const { data: searchData } = await axios.get(searchUrl, { timeout: 15000 });
    const ids = (searchData.esearchresult?.idlist || []);

    if (ids.length === 0) {
      const result = {
        success: true,
        gene,
        significance,
        count: 0,
        variants: [],
        source: 'NCBI ClinVar'
      };
      cache.set(cacheKey, result);
      return res.json(result);
    }

    // Step 2: esummary
    const summaryUrl = `${NCBI_BASE}/esummary.fcgi?db=clinvar&id=${ids.join(',')}&retmode=json`;
    const { data: summaryData } = await axios.get(summaryUrl, { timeout: 15000 });

    const uids = summaryData.result?.uids || [];
    const variants = uids.map(uid => {
      const v = summaryData.result[uid];
      if (!v) return null;
      const conditions = (v.trait_set || []).slice(0, 2).map(t => t.trait_name);
      return {
        variation_id: v.uid || uid,
        title: v.title,
        gene_sort: v.gene_sort,
        clinical_significance: v.clinical_significance?.description,
        last_evaluated: v.clinical_significance?.last_evaluated,
        conditions,
        review_status: v.clinical_significance?.review_status,
        url: `https://www.ncbi.nlm.nih.gov/clinvar/variation/${uid}/`
      };
    }).filter(Boolean);

    const result = {
      success: true,
      gene,
      significance,
      count: variants.length,
      variants,
      source: 'NCBI ClinVar'
    };

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
