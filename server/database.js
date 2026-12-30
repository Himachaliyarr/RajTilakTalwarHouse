import { setServers } from "node:dns";
import { MongoClient } from "mongodb";

export function databaseClient(uri, dnsServers) {
  if (uri.startsWith("mongodb+srv://") && dnsServers?.trim()) {
    setServers(dnsServers.split(",").map((server) => server.trim()));
  }
  // Atlas connection strings often omit the database. Keep the same name as
  // the local store, while respecting a database specified in the URI.
  const hasDatabase = /^mongodb(?:\+srv)?:\/\/[^/?]+\/[^/?]+/.test(uri);
  return new MongoClient(uri, hasDatabase ? {} : { dbName: "rtth" });
}
