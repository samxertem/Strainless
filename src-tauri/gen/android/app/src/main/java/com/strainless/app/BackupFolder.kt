package com.strainless.app

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.File
import java.io.IOException

/** The folder the user picked for weekly backups. It can belong to any app: Files, Drive, OneDrive… */
class BackupFolder(context: Context, private val tree: Uri) {
  private val resolver = context.contentResolver
  private val folderId = DocumentsContract.getTreeDocumentId(tree)

  fun keepAccess() {
    resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
  }

  /** Copies a finished backup into the folder, then removes all but the newest few automatic ones. */
  fun save(backup: File, keep: Int) {
    val existing = automaticBackups()[backup.name]
    val target = existing ?: DocumentsContract.createDocument(
      resolver, DocumentsContract.buildDocumentUriUsingTree(tree, folderId),
      if (backup.extension == "zip") "application/zip" else "application/octet-stream", backup.name,
    ) ?: throw IOException("The folder did not accept the backup")
    try {
      resolver.write(backup, target)
    } catch (e: Exception) {
      runCatching { DocumentsContract.deleteDocument(resolver, target) } // no half backups
      throw e
    }
    automaticBackups().toSortedMap(reverseOrder()).values.drop(keep.coerceAtLeast(1)).forEach {
      runCatching { DocumentsContract.deleteDocument(resolver, it) }
    }
  }

  /** By name, which holds the date. Nothing else in the folder is ever touched. */
  private fun automaticBackups(): Map<String, Uri> {
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId)
    val found = mutableMapOf<String, Uri>()
    resolver.query(children, arrayOf(Document.COLUMN_DISPLAY_NAME, Document.COLUMN_DOCUMENT_ID), null, null, null)?.use {
      while (it.moveToNext()) {
        val name = it.getString(0) ?: continue
        if (AUTOMATIC.matches(name)) found[name] = DocumentsContract.buildDocumentUriUsingTree(tree, it.getString(1))
      }
    }
    return found
  }

  private companion object {
    val AUTOMATIC = Regex("""Strainless-auto-\d{4}-\d{2}-\d{2}\.(zip|strainless)""")
  }
}

/** Copies a finished file to a place the user picked. */
internal fun ContentResolver.write(file: File, target: Uri) {
  val output = openOutputStream(target, "wt") ?: throw IOException("The folder did not accept the file")
  output.use { to -> file.inputStream().use { it.copyTo(to) } }
}
