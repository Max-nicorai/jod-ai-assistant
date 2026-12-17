import { baseApi } from "@/api/baseApi";
import { API_PATHS } from "@/constants/api";

// Login with the demo account. The server keeps the session in an httpOnly cookie, so the app
// never sees a token: it only asks "who is logged in?" (getMe) and logs in or out.
export const authApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    // { user: { username, name } } or { user: null } when nobody is logged in (not an error).
    getMe: build.query({
      query: () => API_PATHS.AUTH_ME,
      providesTags: ["Auth"],
    }),

    // { username, password } → { user }. A wrong password is a 401 with { error }.
    // The user goes straight into getMe's data, so the route guards know at once and nothing has to be
    // asked again. Going on to the next page is PublicRoute's job: it does so as soon as getMe has a user.
    login: build.mutation({
      query: (credentials) => ({ url: API_PATHS.AUTH_LOGIN, method: "POST", body: credentials }),
      async onQueryStarted(_credentials, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          dispatch(authApi.util.upsertQueryEntries([{ endpointName: "getMe", arg: undefined, value: { user: data.user } }]));
        } catch {
          // a wrong password or no connection: the login form shows it
        }
      },
    }),

    logout: build.mutation({
      query: () => ({ url: API_PATHS.AUTH_LOGOUT, method: "POST" }),
    }),
  }),
});

export const { useGetMeQuery, useLoginMutation, useLogoutMutation } = authApi;
