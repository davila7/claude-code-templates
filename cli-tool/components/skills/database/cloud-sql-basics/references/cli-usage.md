# Cloud SQL CLI Usage

The `gcloud sql` command group is used to manage Cloud SQL instances and
related resources.

## Basic Syntax

```bash
gcloud sql [GROUP] [COMMAND] [FLAGS]
```

## Essential Commands

### Instance Management

- **Create an instance:**

  ```bash
  gcloud sql instances create my-instance --database-version=MYSQL_8_0 \
      --tier=db-f1-micro --region=us-central1 \
      --quiet
  ```

- **List instances:**

  ```bash
  gcloud sql instances list --quiet
  ```

- **Describe an instance:**

  ```bash
  gcloud sql instances describe my-instance --quiet
  ```

- **Restart an instance:**

  ```bash
  gcloud sql instances restart my-instance --quiet
  ```

### Database and User Management

- **Create a database:**

  ```bash
  gcloud sql databases create my-db --instance=my-instance --quiet
  ```

- **Create a user:**

  `users create` has no password prompt. Put the flag in a file that only you
  can read, so the password does not appear in the command. Create the file
  empty first:

  ```bash
  install -m 600 /dev/null my-user.yaml
  ```

  Then add the password in an editor. Keep the single quotes, so that YAML
  reads characters like `#`, `!` or `&` literally, and write a single quote in
  the password as `''`. Do not commit the file:

  ```yaml
  # my-user.yaml
  --password: 'my-password'
  ```

  ```bash
  gcloud sql users create my-user --instance=my-instance \
      --flags-file=my-user.yaml \
      --quiet
  ```

  Delete `my-user.yaml` afterwards.

### Operations and Backups

- **List operations:**

  ```bash
  gcloud sql operations list --instance=my-instance --quiet
  ```

- **Create a backup:**

  ```bash
  gcloud sql backups create --instance=my-instance --quiet
  ```

- **Restore from a backup:**

  ```bash
  gcloud sql backups restore backup_id --restore-instance=my-instance --quiet
  ```

## Common Flags

- `--project`: Specifies the project ID.

- `--region`: The region where the instance is located.

- `--format`: Changes output format (e.g., `json`, `yaml`).
