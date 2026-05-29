const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 86400 });

router.get('/', async (req, res) => {
  try {
    const gene = req.query.gene || 'BRCA1';
    const type = req.query.type || 'expression';

    const cacheKey = `protein:${gene}:${type}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const columns = type === 'cancer'
      ? 'g,eg,up,cancerrna'
      : 'g,eg,up,rnatsm,rnabrsm';

    const url = `https://www.proteinatlas.org/api/search_download.php?search=${encodeURIComponent(gene)}&format=json&columns=${columns}&compress=no`;
    const { data } = await axios.get(url, { timeout: 20000 });

    const items = Array.isArray(data) ? data : [];

    const proteins = items.map(p => {
      // Parse tissue-specific RNA (rnatsm) - top 3 by value
      let top_tissues = [];
      if (p['RNA tissue specificity score'] || p['Tissue RNA - Tissue specificity score']) {
        // Try to get tissue data - format varies
      }
      // rnatsm comes as object with tissue: value
      const tissueData = p['RNA tissue specificity score'] || p['rna_tissue_specificity'] || {};
      const brainData = p['RNA brain regional specificity score'] || p['rna_brain_specificity'] || {};

      if (typeof tissueData === 'object') {
        top_tissues = Object.entries(tissueData)
          .sort((a, b) => (b[1] || 0) - (a[1] || 0))
          .slice(0, 3)
          .map(([tissue, value]) => ({ tissue, value }));
      }

      let brain_regions = [];
      if (typeof brainData === 'object') {
        brain_regions = Object.entries(brainData)
          .sort((a, b) => (b[1] || 0) - (a[1] || 0))
          .slice(0, 3)
          .map(([region, value]) => ({ region, value }));
      }

      return {
        gene: p['Gene'] || p['gene'],
        ensembl: p['Ensembl'] || p['ensembl_id'],
        uniprot: p['Uniprot'] || p['uniprot'],
        top_tissues,
        brain_regions
      };
    });

    const result = {
      success: true,
      gene,
      results_count: proteins.length,
      proteins,
      source: 'Human Protein Atlas'
    };

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
