import { createContext, useContext } from "react";
import { type ApiClient, api } from "./client";

/** The API client for this React tree; tests provide one backed by a fake fetch. */
export const ApiContext = createContext<ApiClient>(api);

export const useApi = (): ApiClient => useContext(ApiContext);
