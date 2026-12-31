const path = require('node:path');
module.exports = path.resolve(process.env.GYMLOGG_TEST_CHECKOUT || path.join(__dirname, '../..'));
