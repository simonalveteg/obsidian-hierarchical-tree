# Hierarchical Notes

Hierarchical notes is a plugin lets you create structure in your vault while freeing you from the rigidity of folders. Your notes are displayed in a hierarchical tree using a frontmatter property to define parent-child relations. Your notes essentially function as "virtual folders", where each note can have multiple parent notes and appear to be in multiple "folders" at once. 

Still, folders are not entirely useless. Therefore, Hierarchical Notes gives you some control over which folders your notes end up in. If you create a new note as a child of an existing note, it will be placed into the same folder. When you change the parent of a note and the new parent is in a different folder, a prompt will ask if you want to move the note to that folder as well.

![Vault image](./images/vault-image.png)

## Features

- Browse your notes as a hierarchical tree
- Organize notes into custom groups
- Add your most used notes as shortcuts shown at the top
- Pin notes to have them appear above their siblings
- Advanced search
- Add icons to notes with icon rules, or set one per note
- Easily export notes and their attachments to a zip file
- Rename notes and groups inline from their right-click menus (except the vault group)


## Set a parent

Add a link to a parent note in the `up` frontmatter property:

```yaml
---
up: "[[Parent note]]"
---
```

You can change the parent property in the plugin settings.

## Search

Use `group:`, `path:`, `file:`, `tag:`, `line:`, `section:`, or `[property]` to search specific parts of a note. Prefix a term or operator with `-` to exclude matches, for example `-tag:archived` or `-[status:done]`.

## Note icons

Per-note icons are read from and saved to the `icon` frontmatter property by default. You can change this property in the plugin settings. Changing it does not move existing icon values.

## Undo actions

Actions such as moving notes and changing icons are saved in the **Action History**, where you can see the last 100 actions and undo them if needed. Renames are not included.

## Bases filters
Custom groups and icon rules use the Bases core plugin. Enable **Bases** under **Settings → Core plugins** and reload Hierarchical Notes. Select the edit button on a group or icon rule to configure its icon and Bases filters.

<div align="center">

<img src="./images/group-settings.png" alt="Group settings" width="48%"> <img src="./images/base-filter.png" alt="Base filter" width="48%">

</div>

## AI Usage

This project is 95% vibe coded. I threw together a design in Figma and started implementing it, but quickly lost the motivation to keep going and instead moved over to the cuck chair and merely instructed Copilot on how to proceed. I have brought dishonor upon my family and for that I am sorry, but at least the plugin functions the way I want it to.

## Inspiration

I've used the following plugins religiously, and they have heavily influenced the design choices of this plugin.

- [gr0grig/obsidian-virt-folder](https://github.com/gr0grig/obsidian-virt-folder)
- [johansan/notebook-navigator](https://github.com/johansan/notebook-navigator)