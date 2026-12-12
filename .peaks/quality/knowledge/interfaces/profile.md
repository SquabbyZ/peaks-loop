kind: interface

# Profile service

## Purpose

Read and update the signed-in user's profile.

## Call method

`POST /v1/profile` creates or updates the profile. `GET /v1/profile` reads it.
Both calls require a valid session token.

## Input fields

- displayName: string, required, maximum 30 characters
- bio: string, optional, maximum 200 characters

## Output field tree

- data.id: string
- data.displayName: string
- data.bio: string or null
- data.updatedAt: ISO timestamp
