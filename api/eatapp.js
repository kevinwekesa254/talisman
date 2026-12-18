// Bookings and guests sent by Eat App (webhook). See server/eatapp.js.
module.exports = (req, res) => require('../server/eatapp').handleEatApp(req, res);
