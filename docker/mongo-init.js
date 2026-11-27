const dbName = process.env.MONGO_DB || 'food_ordering';
const user = process.env.MONGO_APP_USER;
const password = process.env.MONGO_APP_PASSWORD;
if (!user || !password) throw new Error('MONGO_APP_USER and MONGO_APP_PASSWORD are required');
db.getSiblingDB(dbName).createUser({
  user,
  pwd: password,
  roles: [{ role: 'readWrite', db: dbName }],
});
