# Set up a live server

These steps have not yet been run against a real Supabase project. Correct them here if something differs.

1. Create a project at [supabase.com](https://supabase.com). Choose the region closest to your translators.
2. Create the setup file:

   ```sh
   npm install
   npm run --silent setup-sql > setup.sql
   ```

3. In Supabase, open the SQL editor, paste in `setup.sql` and run it once.
4. Under Authentication, add the address of your app to the allowed redirect addresses. Google sign-in is optional and needs its own keys from Google.
5. Copy `web/.env.example` to `web/.env.local`. Fill in the project address and the **publishable (anon)** key. Never use the secret or service key here.
6. Run `npm run dev` to try it, or `npm run build` to create the site in `web/dist`.

Supabase's built-in email sender is only meant for testing. Connect an email service before inviting people.

## Connect the public site

In the GitHub repository, open Settings, then Secrets and variables, then Actions, then **Variables**. Add `SUPABASE_URL` and `SUPABASE_KEY`, using the publishable (anon) key. It is meant to be public. Then run the "Publish site" action once. From then on the demo button becomes "Start translating", and the data refreshes every night.

## Make someone a language lead

```sql
update profiles set is_lead = true where nickname = 'their nickname';
```

**Do this for at least one person in each language before you invite others.** No word can be accepted until a language has someone trusted.

Leads get a Lead page in the app. There they can trust people they know, pause accounts, look at unusual pairs and give advice on words people can't agree on.
