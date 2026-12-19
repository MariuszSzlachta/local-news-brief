export const accountsRoutes = {
  pages: {
    home: "/",
    access: "/access",
    account: "/account",
  },
  access: {
    modes: {
      register: "/access?mode=register",
      confirm: "/access?mode=confirm",
      signIn: "/access?mode=sign-in",
      recover: "/access?mode=recover",
      reset: "/access?mode=reset",
    },
    statuses: {
      register: { invalid: "/access?mode=register&status=invalid" },
      confirm: {
        sent: "/access?mode=confirm&status=sent",
        invalid: "/access?mode=confirm&status=invalid",
      },
      signIn: {
        confirmed: "/access?mode=sign-in&status=confirmed",
        reset: "/access?mode=sign-in&status=reset",
        invalid: "/access?mode=sign-in&status=invalid",
      },
      recover: { invalid: "/access?mode=recover&status=invalid" },
      reset: {
        sent: "/access?mode=reset&status=sent",
        invalid: "/access?mode=reset&status=invalid",
      },
    },
  },
  forms: {
    register: "/api/accounts/register",
    confirm: "/api/accounts/confirm",
    "sign-in": "/api/accounts/sign-in",
    recover: "/api/accounts/recover",
    reset: "/api/accounts/reset",
    "sign-out": "/api/accounts/sign-out",
  },
} as const;
