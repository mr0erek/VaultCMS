db.getSiblingDB('vaultcms').createUser({
  user: 'vaultcms', pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{role:'readWrite',db:'vaultcms'}],
});
